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
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  update();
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
audio.onplaying = () => { if (player.engine === 'audio') { failures = 0; setPlaying(true); } };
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
  const song = player.queue.next(true);
  if (!song) { player.finished = true; return; }
  queueChanged();
  if (sleep.afterSong) { setSleep(0); emit('song', song); emit('toast', 'Sleep timer: stopped after that song.'); return; }
  load(song);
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
  handle('play', toggle);
  handle('pause', toggle);
  handle('nexttrack', next);
  handle('previoustrack', previous);
  handle('seekto', (d) => seek(d.seekTime));
}
