// Plays the queue through one of two engines: an <audio> element (Audius and uploaded files)
// or YouTube's own embedded player, which YouTube requires to stay visible while it plays.

import { Queue } from './queue.js';
import { state, kv, files, emit, remember, setSetting } from './store.js';
import { resolve, nextAlternative, audiusUrl, similar } from './sources.js';

const audio = new Audio();
audio.preload = 'auto';

export const player = {
  queue: new Queue(),
  engine: null, // 'audio' | 'youtube'
  playing: false,
  loading: false,
  loadedId: null, // song currently loaded in an engine
};

let token = 0;
let failures = 0;
let blobUrl = '';
let yt = null;
let ytReady = null;
let ytStarting = false;

const update = () => emit('player');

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
  player.playing = playing;
  player.loading = loading;
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  update();
}

// ---- YouTube ----
function youtubePlayer(vid) {
  ytReady ||= new Promise((resolve, reject) => {
    const fail = () => { ytReady = null; reject(Object.assign(new Error('Couldn\'t load the YouTube player. Check your internet or ad blocker.'), { code: 'offline' })); };
    const timeout = setTimeout(fail, 15000);
    const create = () => {
      yt = new window.YT.Player('yt', {
        width: '100%', height: '100%', videoId: vid,
        playerVars: { playsinline: 1, rel: 0, origin: location.origin },
        events: {
          onReady: () => { clearTimeout(timeout); resolve(yt); },
          onStateChange: onYouTubeState,
          onError: onYouTubeError,
          onAutoplayBlocked: () => { ytStarting = false; setPlaying(false); emit('toast', 'Tap the video to start it.'); },
        },
      });
    };
    if (window.YT?.Player) return create();
    window.onYouTubeIframeAPIReady = create;
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { s.remove(); clearTimeout(timeout); fail(); };
    document.head.append(s);
  });
  return ytReady;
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
}

function failed(song, message) {
  player.loadedId = null;
  setPlaying(false);
  emit('toast', song ? `${message} (${song.title})` : message);
  if (++failures < 3 && player.queue.upcoming.length) next();
}

/** Load and play a song. `source` skips the lookup when a version was already picked. */
export async function load(song = player.queue.current, source = null) {
  if (!song) return;
  const mine = ++token;
  stopEngines();
  player.engine = null;
  player.loadedId = null;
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
    } else {
      let url = audiusUrl(source.ref);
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
    remember(song);
    describe(song);
    keepGoing(song);
  } catch (err) {
    if (mine !== token || err.name === 'AbortError') return;
    if (err.name === 'NotAllowedError') { player.loadedId = song.id; setPlaying(false); emit('toast', 'Press play to start.'); return; }
    if (err.name === 'NotSupportedError') return; // audio.onerror reports it
    setPlaying(false);
    if (['no_key', 'bad_key', 'quota', 'none'].includes(err.code)) emit('unmatched', { song, code: err.code, message: err.message });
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
  const more = await similar(song).catch(() => []);
  if (player.queue !== q || q.upcoming.length > 1) return;
  const have = new Set(q.items.map((i) => i.song.id));
  const fresh = more.filter((s) => !have.has(s.id));
  if (fresh.length) { q.add(fresh.map((s) => ({ ...s, auto: true }))); queueChanged(); }
}

function ended() {
  setPlaying(false);
  const song = player.queue.next(true);
  if (!song) return;
  queueChanged();
  load(song);
}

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
  else player.playing ? audio.pause() : audio.play().catch(() => {});
}
export function next() {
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
}
export function setVolume(value) {
  audio.volume = value / 100;
  yt?.setVolume?.(value);
  setSetting('volume', value);
}
export function position() {
  if (player.loadedId) {
    if (player.engine === 'youtube' && yt?.getCurrentTime) return { time: yt.getCurrentTime() || 0, dur: yt.getDuration() || 0 };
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
