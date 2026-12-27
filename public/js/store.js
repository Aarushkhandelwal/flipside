// Everything the listener owns lives in this browser (IndexedDB): playlists, history, settings and uploaded files.

const DB = 'flipside';
let dbPromise;

function open() {
  dbPromise ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('kv');
      req.result.createObjectStore('files');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run(store, mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = action(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const kv = {
  get: (key) => run('kv', 'readonly', (s) => s.get(key)),
  set: (key, value) => run('kv', 'readwrite', (s) => s.put(value, key)),
};
export const files = {
  get: (id) => run('files', 'readonly', (s) => s.get(id)),
  set: (id, value) => run('files', 'readwrite', (s) => s.put(value, id)),
  delete: (id) => run('files', 'readwrite', (s) => s.delete(id)),
};

export const events = new EventTarget();
export const emit = (type, detail) => events.dispatchEvent(new CustomEvent(type, { detail }));
export const on = (type, fn) => events.addEventListener(type, (e) => fn(e.detail));

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

function guessCountry() {
  const region = (navigator.language || '').split('-').find((p, i) => i && /^[A-Za-z]{2}$/.test(p));
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (/Kolkata|Calcutta/.test(zone)) return 'in';
  return (region || 'us').toLowerCase();
}

const blank = () => ({
  songs: {},
  playlists: [{ id: 'mine', name: 'Liked Songs', songIds: [] }],
  history: [], // newest first: { song, at }
  matches: {}, // song id -> which recording plays for it
  settings: { ytKey: '', country: guessCountry(), radio: true, study: true, volume: 100, sideOpen: true, sideWidth: 380, navWidth: 236, navSlim: false, shifts: {}, holiday: false, pins: ['trending', 'global50', 'top100'] },
});

export const state = blank();

const MONTH = 30 * 86400e3;

export async function load() {
  try {
    const saved = await kv.get('library');
    if (saved) Object.assign(state, saved, { settings: { ...state.settings, ...saved.settings } });
    if (playlist('mine')?.name === 'My songs') playlist('mine').name = 'Liked Songs'; // its name until December 2026
  } catch (err) {
    console.warn('Storage unavailable', err);
    emit('storage-error');
  }
}

let timer;
export function save() {
  clearTimeout(timer);
  timer = setTimeout(saveNow, 250);
}

export async function saveNow() {
  clearTimeout(timer);
  timer = null;
  const used = new Set(state.playlists.flatMap((p) => p.songIds));
  for (const id of Object.keys(state.songs)) {
    if (!used.has(id)) delete state.songs[id];
  }
  const recent = new Set(state.history.map((h) => h.song.id));
  for (const [id, m] of Object.entries(state.matches)) {
    if (!used.has(id) && !recent.has(id) && Date.now() - m.at > MONTH) delete state.matches[id];
  }
  try {
    await kv.set('library', JSON.parse(JSON.stringify(state)));
  } catch (err) {
    console.warn('Save failed', err);
    emit('storage-error');
  }
}
addEventListener('pagehide', () => timer && saveNow());

const changed = () => { save(); emit('library'); };

export const playlist = (id) => state.playlists.find((p) => p.id === id);
export const songsOf = (p) => p.songIds.map((id) => state.songs[id]).filter(Boolean);
export const isMine = (songId) => playlist('mine').songIds.includes(songId);

/** Adds songs that aren't there yet. Returns how many were new. */
export function addTo(playlistId, songs) {
  const p = playlist(playlistId);
  const have = new Set(p.songIds);
  let added = 0;
  for (const song of songs) {
    if (have.has(song.id)) continue;
    have.add(song.id);
    state.songs[song.id] ||= { ...song, addedAt: Date.now() };
    p.songIds.push(song.id);
    added++;
  }
  if (added) changed();
  return added;
}

/** Puts songs at a chosen place in a playlist, moving any that are already there. Returns how many were new. */
export function placeIn(playlistId, songs, index) {
  const p = playlist(playlistId);
  const ids = [...new Set(songs.map((s) => s.id))], moving = new Set(ids);
  const fresh = ids.filter((id) => !p.songIds.includes(id)).length;
  for (const song of songs) state.songs[song.id] ||= { ...song, addedAt: Date.now() };
  const rest = (list) => list.filter((id) => !moving.has(id));
  p.songIds = [...rest(p.songIds.slice(0, index)), ...ids, ...rest(p.songIds.slice(index))];
  changed();
  return fresh;
}

export function removeFrom(playlistId, songId) {
  const p = playlist(playlistId);
  p.songIds = p.songIds.filter((id) => id !== songId);
  if (songId.startsWith('f:') && !state.playlists.some((x) => x.songIds.includes(songId))) {
    files.delete(songId).catch(() => {});
    state.history = state.history.filter((h) => h.song.id !== songId);
  }
  changed();
}

export function createPlaylist(name, extra = {}) {
  const p = { id: newId(), name, songIds: [], ...extra };
  state.playlists.push(p);
  changed();
  return p;
}

export function updatePlaylist(id, patch) {
  Object.assign(playlist(id), patch);
  changed();
}

export function deletePlaylist(id) {
  if (id === 'mine') return;
  const gone = playlist(id);
  state.playlists = state.playlists.filter((p) => p !== gone);
  for (const songId of gone.songIds) {
    if (songId.startsWith('f:') && !state.playlists.some((x) => x.songIds.includes(songId))) files.delete(songId).catch(() => {});
  }
  changed();
}

/** Someone chose to keep this song, which says they like it. */
export const saved = (song, playlistId) => emit('saved', { song, mine: playlistId === 'mine' });

export function remember(song) {
  state.history = [{ song, at: Date.now() }, ...state.history.filter((h) => h.song.id !== song.id)].slice(0, 100);
  save();
  emit('history');
}

export function setMatch(songId, match) {
  state.matches[songId] = { ...match, at: Date.now() };
  save();
}

export function setSetting(key, value) {
  state.settings[key] = value;
  save();
  emit('settings', key);
}

/** Seconds to move a song's lyrics by, as set by hand. */
export const shiftOf = (id) => state.settings.shifts[id] || 0;
export function addShift(id, by) {
  const { [id]: old = 0, ...rest } = state.settings.shifts;
  setSetting('shifts', Object.fromEntries([...Object.entries(rest).slice(-200), [id, old + by]]));
}

// ---- moving to another device ----
export function backup(extra) {
  const own = (id) => id.startsWith('f:');
  return JSON.stringify({
    flipside: 1,
    songs: Object.fromEntries(Object.entries(state.songs).filter(([id]) => !own(id))),
    playlists: state.playlists.map((p) => ({ ...p, songIds: p.songIds.filter((id) => !own(id)) })),
    matches: state.matches,
    ...extra,
  });
}

export function restore(text) {
  let data;
  try { data = JSON.parse(text); } catch { /* handled below */ }
  if (data?.flipside !== 1 || !Array.isArray(data.playlists) || typeof data.songs !== 'object') {
    throw new Error('That isn\'t a Flipside backup file.');
  }
  let added = 0;
  for (const p of data.playlists) {
    const songs = (p.songIds || []).map((id) => data.songs[id]).filter((s) => s?.id && s.title);
    let target = p.id === 'mine' ? playlist('mine') : playlist(p.id) || state.playlists.find((x) => p.source && x.source?.id === p.source.id);
    if (!target) target = createPlaylist(String(p.name || 'Playlist'), { id: String(p.id), art: p.art, source: p.source, seen: p.seen || [], total: p.total, shown: p.shown });
    added += addTo(target.id, songs);
  }
  state.matches = { ...data.matches, ...state.matches };
  changed();
  return added;
}
