// Plays the queue through one of two engines: an <audio> element (Audius and uploaded files)
// or the official YouTube and Spotify players, which have to stay visible while they play.

import { Queue } from './queue.js';
import { state, kv, files, emit, remember, setSetting } from './store.js';
import { youtubeApi, spotifyApi } from './embed.js';
import { resolve, applePreview, nextAlternative, audiusUrl, hasKey } from './sources.js';
import { similar, reorder } from './discover.js';

const audio = new Audio();
audio.preload = 'auto';

export const player = {
  queue: new Queue(),
  engine: null, // 'audio' | 'youtube' | 'spotify'
  preview: false, // only 30 seconds of this song are available
  playing: false,
  loading: false,
  loadedId: null, // song currently loaded in an engine
  finished: false, // the last song in the queue has ended
  holdAtEnd: false, // stay on this song when it ends, to show how someone sang it
  version: '', // 'karaoke' while a version without the singer plays
};

let token = 0;
let failures = 0;
let blobUrl = '';
let yt = null;
let ytReady = null;
let ytStarting = false;

const update = () => emit('player');

// ---- how much of each song gets heard ----
let listen = null; // { id, song, heard }
let countedAt = Date.now();
/** Adds the time since the last count. Uses the clock, because browsers slow timers down (to one a minute) in tabs you aren't looking at. */
function countTime() {
  const now = Date.now();
  if (listen && player.playing && !player.loading) listen.heard += Math.min(90, Math.max(0, (now - countedAt) / 1000)); // more than 90 s means the device slept
  countedAt = now;
}

// Closing the tab ends the page before a normal save can finish. So the song being heard is also kept in
// localStorage, which saves at once, and is counted the next time Flipside opens.
const UNFINISHED = 'flipside-listen';
const unfinished = () => { try { return JSON.parse(localStorage.getItem(UNFINISHED)); } catch { return null; } };
function keepListen() {
  countTime();
  if (!listen || listen.heard < 30) return;
  if (listen.kept && unfinished()?.id !== listen.id) listen.taken = true; // another tab has counted it
  if (listen.taken) return;
  const { sound, ...song } = listen.song;
  try {
    localStorage.setItem(UNFINISHED, JSON.stringify({ id: listen.id, song, heard: listen.heard, dur: position().dur || song.dur, preview: player.preview, at: Date.now() }));
    listen.kept = true;
  } catch { /* storage is off or full: this one song may go uncounted */ }
}
let ticks = 0;
setInterval(() => { countTime(); if (++ticks % 5 === 0 && player.playing) keepListen(); }, 1000);
addEventListener('pagehide', keepListen);
document.addEventListener('visibilitychange', () => document.hidden && keepListen());

/** Counts the song that was playing when Flipside was last closed. */
export function countUnfinished() {
  const last = unfinished();
  try { localStorage.removeItem(UNFINISHED); } catch { /* storage is off */ }
  if (last?.song?.title && last.heard >= 30) emit('heard', { ...last, how: 'left' });
}

/** Reports the song being left. `how` is 'done', 'skip' or 'left'. */
function leave(how) {
  countTime();
  const was = listen;
  listen = null;
  if (!was) return;
  if (was.kept) {
    if (was.taken || unfinished()?.id !== was.id) return;
    localStorage.removeItem(UNFINISHED);
  }
  const { dur } = position();
  emit('heard', { song: was.song, heard: was.heard, dur: dur || was.song.dur, how, preview: player.preview });
  if (how === 'skip' && player.queue.resuggest(reorder)) queueChanged();
}

export async function restoreSession() {
  const saved = await kv.get('session').catch(() => null);
  if (saved) player.queue = new Queue(saved);
  audio.volume = state.settings.volume / 100;
}
let saveTimer;
export function queueChanged() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => kv.set('session', JSON.parse(JSON.stringify(player.queue))).catch(() => {}), 300);
  emit('queue');
}

function setPlaying(playing, loading = false) {
  countTime();
  player.playing = playing;
  player.loading = loading;
  holdControls();
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  tellPosition();
  update();
}

// ---- the media controls in Windows, on keyboards and on lock screens ----
// Those belong to whichever part of the page is playing. While a YouTube or Spotify player is, that's their
// frame, which knows nothing about the queue, so previous and next are greyed out. The browser prefers the
// main page if it plays something too, so a silent track runs alongside. iPhones may play only one thing at once.
const onePlayer = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
let quiet = null;
function holdControls() {
  if (onePlayer || !('mediaSession' in navigator)) return;
  if (!(player.playing && (player.engine === 'youtube' || player.engine === 'spotify'))) { quiet?.pause(); return; }
  quiet ||= Object.assign(new Audio(URL.createObjectURL(silence(10))), { loop: true });
  if (quiet.paused) quiet.play().catch(() => {});
}
/** A silent sound file. Browsers ignore anything under 5 seconds. */
function silence(seconds) {
  const rate = 8000, size = rate * seconds, head = new DataView(new ArrayBuffer(44));
  const word = (at, text) => [...text].forEach((c, i) => head.setUint8(at + i, c.charCodeAt(0)));
  word(0, 'RIFF'); head.setUint32(4, 36 + size, true); word(8, 'WAVEfmt '); head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, 1, true);
  head.setUint32(24, rate, true); head.setUint32(28, rate, true); head.setUint16(32, 1, true); head.setUint16(34, 8, true); word(36, 'data'); head.setUint32(40, size, true);
  return new Blob([head, new Uint8Array(size).fill(128)], { type: 'audio/wav' });
}
function tellPosition(time = position().time) {
  const { dur } = position();
  try { if (dur > 0) navigator.mediaSession?.setPositionState?.({ duration: dur, position: Math.min(dur, Math.max(0, time)) }); } catch { /* not ready yet */ }
}

// ---- YouTube ----
function youtubePlayer(vid) {
  ytReady ||= (async () => {
    const YT = await youtubeApi();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Object.assign(new Error('The YouTube player didn\'t start. Try again.'), { code: 'offline' })), 15000);
      yt = new YT.Player('yt', {
        width: '100%', height: '100%', videoId: vid,
        playerVars: { playsinline: 1, rel: 0, origin: location.origin },
        events: {
          onReady: () => { clearTimeout(timeout); resolve(yt); },
          onStateChange: onYouTubeState,
          onError: onYouTubeError,
          onAutoplayBlocked: () => { ytStarting = false; setPlaying(false); emit('toast', 'Tap the video to start it.'); },
        },
      });
    });
  })().catch((err) => { ytReady = null; throw err; });
  return ytReady;
}

// ---- Spotify ----
let spotify = null;
let spotifyReady = () => {};
let spotifyAt = { uri: '', time: 0, dur: 0, done: false };

async function loadSpotify(id, isCurrent) {
  const uri = `spotify:track:${id}`;
  const api = await spotifyApi();
  if (!isCurrent()) return;
  spotifyAt = { uri, time: 0, dur: 0, done: false };
  const ready = new Promise((r) => { spotifyReady = r; setTimeout(r, 6000); });
  if (spotify) spotify.loadUri(uri);
  else {
    const spot = document.createElement('div');
    document.getElementById('spotify').replaceChildren(spot);
    await new Promise((made) => api.createController(spot, { uri, width: '100%', height: 152 }, (c) => {
      spotify = c;
      c.addListener('ready', () => spotifyReady());
      c.addListener('playback_update', onSpotifyUpdate);
      made();
    }));
  }
  await ready;
  if (!isCurrent()) return;
  spotify.play();
  setTimeout(() => {
    if (isCurrent() && player.engine === 'spotify' && player.loading) { setPlaying(false); emit('toast', 'Press play in the Spotify player to start.'); }
  }, 7000);
}

function onSpotifyUpdate({ data }) {
  if (player.engine !== 'spotify' || spotifyAt.done || (data.playingURI && data.playingURI !== spotifyAt.uri)) return;
  spotifyAt.time = data.position / 1000;
  spotifyAt.dur = data.duration / 1000;
  // Signed-out listeners get a 30-second clip; the song's real length gives that away.
  player.preview = spotifyAt.dur > 0 && spotifyAt.dur < 31 && (player.queue.current?.dur || 0) > 40;
  if (data.duration > 0 && data.position >= data.duration - 60) { spotifyAt.done = true; ended(); return; }
  if (!data.isPaused) failures = 0;
  if (player.playing === data.isPaused || player.loading !== data.isBuffering) setPlaying(!data.isPaused, data.isBuffering);
}

function onYouTubeState({ data }) {
  if (player.engine !== 'youtube') return;
  if (data === 1) { ytStarting = false; failures = 0; setPlaying(true); }
  else if (data === 3) setPlaying(player.playing, true);
  else if (data === 2 && !ytStarting) setPlaying(false);
  else if (data === 0 && !ytStarting) ended();
}

function onYouTubeError({ data }) {
  if (player.engine !== 'youtube') return;
  if (data === 153) { setPlaying(false); emit('toast', 'YouTube couldn\'t tell which site is playing the video. Turn off strict privacy blocking for this site.'); return; }
  if ((data === 101 || data === 150) && /^[\d.]+$|^\[/.test(location.hostname)) { // YouTube refuses most official music videos on number-only addresses
    player.loadedId = null;
    setPlaying(false);
    emit('toast', `YouTube blocks this video at ${location.hostname}. Open Flipside at its web address (or localhost on the computer) to play it.`);
    return;
  }
  const song = player.queue.current;
  const other = song && nextAlternative(song);
  if (other) load(song, other);
  else failed(song, 'YouTube won\'t play that one here.');
}

// ---- audio element ----
audio.onplaying = () => { if (player.engine === 'audio') { failures = 0; mixer?.ctx.resume(); setPlaying(true); } };
audio.onpause = () => { if (player.engine === 'audio' && !audio.ended) setPlaying(false); };
audio.onwaiting = () => { if (player.engine === 'audio') setPlaying(player.playing, true); };
audio.onended = () => { if (player.engine === 'audio') ended(); };
audio.onerror = () => {
  if (player.engine === 'audio' && audio.getAttribute('src')) failed(player.queue.current, 'That song couldn\'t be loaded.');
};

function stopEngines() {
  if (yt?.stopVideo && player.engine === 'youtube') yt.stopVideo();
  if (player.engine === 'audio') audio.pause();
  if (player.engine === 'spotify') spotify?.pause();
}

function failed(song, message) {
  listen = null;
  player.loadedId = null;
  setPlaying(false);
  emit('toast', song ? `${message} (${song.title})` : message);
  if (++failures < 3 && player.queue.upcoming.length) next();
}

/** Load and play a song. `source` skips the lookup when a version was already picked. */
export async function load(song = player.queue.current, source = null) {
  if (!song) return;
  const mine = ++token;
  player.finished = false;
  leave('left');
  stopEngines();
  player.engine = null;
  player.loadedId = null;
  player.preview = false;
  player.version = source?.karaoke ? 'karaoke' : '';
  setPlaying(false, true);
  emit('song', song);
  try {
    source ||= await resolve(song);
    if (mine !== token) return;
    if (source.src === 'youtube') {
      player.engine = 'youtube';
      ytStarting = true;
      update(); // shows the video area before anything plays in it
      const p = await youtubePlayer(source.ref);
      if (mine !== token) return;
      p.setVolume(state.settings.volume);
      p.loadVideoById(source.ref);
    } else if (source.src === 'spotify') {
      player.engine = 'spotify';
      update();
      await loadSpotify(source.ref, () => mine === token);
    } else {
      let url = source.src === 'preview' ? source.ref : audiusUrl(source.ref);
      player.preview = source.src === 'preview';
      if (source.src === 'file') {
        const file = await files.get(source.ref).catch(() => null);
        if (mine !== token) return;
        if (!file) return failed(song, 'That file isn\'t on this device.');
        URL.revokeObjectURL(blobUrl);
        url = blobUrl = URL.createObjectURL(file);
      }
      player.engine = 'audio';
      audio.src = url;
      update();
      await audio.play();
    }
    if (mine !== token) return;
    player.loadedId = song.id;
    countTime();
    listen = { id: Math.random().toString(36).slice(2), song, heard: 0 };
    remember(song);
    describe(song);
    keepGoing(song);
  } catch (err) {
    if (mine !== token || err.name === 'AbortError') return;
    if (err.name === 'NotAllowedError') { player.loadedId = song.id; setPlaying(false); emit('toast', 'Press play to start.'); return; }
    if (err.name === 'NotSupportedError') return; // audio.onerror reports it
    if (source?.src === 'spotify') { // Spotify's player didn't load; Apple may still have a preview
      const other = await applePreview(song).catch(() => null);
      if (mine !== token) return;
      if (other) { load(song, other); return; }
    }
    player.engine = null;
    setPlaying(false);
    if (err.code === 'none') emit('unmatched', { song, code: err.code, message: err.message });
    else emit('toast', err.message);
  }
}

function describe(song) {
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: song.title, artist: song.artist, artwork: song.art ? [{ src: song.art, sizes: '300x300' }] : [],
  });
}

/** Near the end of the queue, line up similar songs. */
async function keepGoing(song) {
  const q = player.queue;
  if (!state.settings.radio || q.repeat !== 'off' || q.upcoming.length > 1) return;
  const more = await similar(song, 6, hasKey() || player.preview).catch(() => []);
  if (player.queue !== q || q.upcoming.length > 1) return;
  const have = new Set(q.items.map((i) => i.song.id));
  const fresh = more.filter((s) => !have.has(s.id));
  if (fresh.length) { q.append(fresh.map((s) => ({ ...s, auto: true }))); queueChanged(); }
}

function ended() {
  leave('done');
  setPlaying(false);
  if (player.holdAtEnd) { player.loadedId = null; emit('song-end', player.queue.current); return; }
  const song = player.queue.next(true);
  if (!song) { player.finished = true; return; }
  queueChanged();
  if (sleep.afterSong) { setSleep(0); emit('song', song); emit('toast', 'Sleep timer: stopped after that song.'); return; }
  load(song);
}

// ---- less of the singer ----
// Singers are usually mixed equally into the left and right channels, so taking one from the other removes most
// of the voice. The bass sits in the middle too, and is added back. This needs the sound itself, so it can't work
// on YouTube or Spotify players.
let mixer = null;
function makeMixer() {
  const ctx = new AudioContext();
  const gain = (value, more) => { const g = Object.assign(ctx.createGain(), more); g.gain.value = value; return g; };
  const both = gain(1, { channelCount: 2, channelCountMode: 'explicit' }); // one-channel songs become two equal ones
  const split = ctx.createChannelSplitter(2), side = gain(1.2), minus = gain(-1), dry = gain(1), wet = gain(0);
  const middle = gain(0.9, { channelCount: 1, channelCountMode: 'explicit' });
  const bass = Object.assign(ctx.createBiquadFilter(), { type: 'lowpass' });
  bass.frequency.value = 150;
  const hear = [ctx.createAnalyser(), ctx.createAnalyser()];
  ctx.createMediaElementSource(audio).connect(both);
  both.connect(split); both.connect(dry); both.connect(middle); both.connect(hear[0]);
  split.connect(side, 0); split.connect(minus, 1); minus.connect(side);
  side.connect(wet); side.connect(hear[1]);
  middle.connect(bass); bass.connect(wet);
  dry.connect(ctx.destination); wet.connect(ctx.destination);
  const level = (a) => { const d = new Float32Array(a.fftSize); a.getFloatTimeDomainData(d); return Math.sqrt(d.reduce((n, x) => n + x * x, 0) / d.length); };
  return { ctx, dry, wet, levels: () => hear.map(level) };
}
/** Turns the singer down in songs that play as plain sound. Resolves to whether it's on. */
export async function lessVoice(on) {
  if (!mixer) {
    if (!on || player.engine !== 'audio') return false;
    const { currentTime, src, paused } = audio;
    audio.crossOrigin = 'anonymous'; // without this, browsers silence sound from other sites here
    if (src) { audio.src = src; audio.currentTime = currentTime; if (!paused) audio.play().catch(() => {}); }
    mixer = makeMixer();
  }
  const { ctx, dry, wet, levels } = mixer;
  await ctx.resume();
  const fade = (g, value) => g.gain.setTargetAtTime(value, ctx.currentTime, 0.08);
  fade(dry, on ? 0 : 1); fade(wet, on ? 1 : 0);
  if (!on) return false;
  // Nothing left without the middle means the whole song is one-channel, and this would only mute it.
  let all = 0, rest = 0;
  for (let i = 0; i < 20 && player.playing; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const [a, b] = levels(); all += a; rest += b;
  }
  if (all > 0.02 && rest < all * 0.03) {
    fade(dry, 1); fade(wet, 0);
    emit('toast', 'The voice can\'t be separated in this recording.');
    return false;
  }
  return true;
}

// ---- sleep timer ----
export const sleep = { at: 0, afterSong: false };
const FADE = 12e3;
/** Stops the music after some minutes, after 'song', or never (0). */
export function setSleep(when) {
  if (sleep.at) setLoudness(state.settings.volume); // undo a fade that had begun
  sleep.afterSong = when === 'song';
  sleep.at = when > 0 ? Date.now() + when * 60e3 : 0;
  emit('sleep');
}
function setLoudness(value) {
  audio.volume = value / 100;
  yt?.setVolume?.(value);
}
setInterval(() => {
  if (!sleep.at) return;
  const left = sleep.at - Date.now();
  if (left <= 0) {
    if (player.playing) toggle();
    setTimeout(() => setSleep(0), 400); // quiet until it has really stopped
  } else if (left < FADE) setLoudness(Math.round(state.settings.volume * (left / FADE)));
}, 1000);

// ---- controls ----
export function playSongs(songs, index = null) {
  if (!songs.length) return;
  failures = 0;
  player.queue.start(songs, index);
  queueChanged();
  load();
}
export function toggle() {
  const song = player.queue.current;
  if (!song) return;
  if (player.loadedId !== song.id) { if (!player.loading) { failures = 0; load(song); } return; }
  if (player.engine === 'youtube') player.playing ? yt.pauseVideo() : yt.playVideo();
  else if (player.engine === 'spotify') { if (spotifyAt.done) load(song); else player.playing ? spotify.pause() : spotify.resume(); }
  else player.playing ? audio.pause() : audio.play().catch(() => {});
}
export function next() {
  leave('skip');
  if (player.queue.next()) { queueChanged(); load(); }
}
export function previous() {
  if (position().time > 4 || player.queue.pos <= 0) return seek(0);
  player.queue.previous();
  queueChanged();
  load();
}
export function jump(qid) {
  failures = 0;
  player.queue.jump(qid);
  queueChanged();
  load();
}
export function seek(time) {
  tellPosition(time);
  if (player.engine === 'youtube') yt?.seekTo?.(time, true);
  else if (player.engine === 'audio') audio.currentTime = time;
  else if (player.engine === 'spotify') { spotifyAt.time = time; spotify?.seek(Math.floor(time)); }
}
export function setVolume(value) {
  audio.volume = value / 100;
  yt?.setVolume?.(value);
  setSetting('volume', value);
}
export function position() {
  if (player.loadedId) {
    if (player.engine === 'youtube' && yt?.getCurrentTime) return { time: yt.getCurrentTime() || 0, dur: yt.getDuration() || 0 };
    if (player.engine === 'spotify') return { time: spotifyAt.time, dur: spotifyAt.dur };
    if (player.engine === 'audio') return { time: audio.currentTime, dur: Number.isFinite(audio.duration) ? audio.duration : 0 };
  }
  return { time: 0, dur: player.queue.current?.dur || 0 };
}

if ('mediaSession' in navigator) {
  const handle = (name, fn) => { try { navigator.mediaSession.setActionHandler(name, fn); } catch { /* not supported here */ } };
  handle('play', () => player.playing || toggle());
  handle('pause', () => player.playing && toggle());
  handle('nexttrack', next);
  handle('previoustrack', previous);
  handle('seekto', (d) => seek(d.seekTime));
  handle('seekforward', (d) => seek(position().time + (d.seekOffset || 10)));
  handle('seekbackward', (d) => seek(Math.max(0, position().time - (d.seekOffset || 10))));
}
