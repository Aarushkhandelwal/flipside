// Finds songs worth suggesting: gathers candidates, listens to a clip of each, and ranks them by taste.
// Everything learned stays in this browser.

import { state, kv, on, emit, files, isMine } from './store.js';
import { songKey } from './parse.js';
import { shuffled } from './queue.js';
import { RATE, scaled } from './sound.js';
import { weigh, profile, arrange, average, score } from './taste.js';
import { PERIODS, emptyDiary, note, tally, favoured, mergeDiary } from './stats.js';
import * as music from './sources.js';

let taste = { events: [], seen: {}, since: 0, picked: [] };
let diary = emptyDiary();
let sounds = {}; // songKey -> how it sounds
let timer;
const save = () => { clearTimeout(timer); timer = setTimeout(() => { kv.set('taste', taste).catch(() => {}); kv.set('sounds', sounds).catch(() => {}); }, 800); };

export async function loadTaste() {
  taste = { ...taste, ...await kv.get('taste').catch(() => null) };
  sounds = await kv.get('sounds').catch(() => null) || {};
  diary = await kv.get('plays').catch(() => null) || diary;
}
/** Artists chosen by hand count like a few good listens. */
const chosen = () => taste.picked.map((artist) => ({ key: '', artist, genre: '', w: 2, at: Date.now() - 10 * 86400e3 }));
const current = () => profile([...chosen(), ...taste.events], sounds);
export const picked = () => taste.picked;
export function setPicked(names) { taste.picked = names; save(); emit('taste'); }

// ---- listening ----
let worker, asked = 0;
const waiting = new Map();
function inWorker(samples) {
  if (!worker) {
    worker = new Worker('/js/sound-worker.js', { type: 'module' });
    worker.onmessage = ({ data }) => { waiting.get(data.id)?.(data.result); waiting.delete(data.id); };
    worker.onerror = () => { waiting.forEach((done) => done(null)); waiting.clear(); };
  }
  return new Promise((done) => { waiting.set(++asked, done); worker.postMessage({ id: asked, samples }, [samples.buffer]); });
}

async function clipOf(song) { // { data, genre }
  if (song.src === 'file') { // a slice from the middle; works for MP3s
    const file = await files.get(song.ref);
    return { data: await file.slice(Math.floor(file.size * 0.4), Math.floor(file.size * 0.4) + 700e3).arrayBuffer() };
  }
  const { ref, genre } = await music.findClip(song);
  const res = await fetch(ref, { headers: { Range: 'bytes=0-524287' } }); // about 15 seconds
  if (!res.ok) throw new Error(`Clip: ${res.status}`);
  return { data: await res.arrayBuffer(), genre };
}

const busy = new Map();
/** How a song sounds, or null when there's no clip to listen to. Each song is only studied once. */
export function soundOf(song) {
  const key = songKey(song);
  if (sounds[key]) return Promise.resolve(sounds[key]);
  if (!state.settings.study) return Promise.resolve(null);
  if (!busy.has(key)) {
    busy.set(key, (async () => {
      const { data, genre } = await clipOf(song);
      const clip = await new OfflineAudioContext(1, RATE, RATE).decodeAudioData(data);
      const mono = new Float32Array(clip.length);
      for (let c = 0; c < clip.numberOfChannels; c++) clip.getChannelData(c).forEach((v, i) => { mono[i] += v / clip.numberOfChannels; });
      const m = await inWorker(mono);
      if (!m) return null;
      const keys = Object.keys(sounds);
      if (keys.length > 4000) keys.slice(0, 500).forEach((k) => delete sounds[k]);
      sounds[key] = { ...scaled(m), ...(genre && { genre }) };
      save();
      return sounds[key];
    })().catch(() => null).finally(() => busy.delete(key)));
  }
  return busy.get(key);
}

export async function study(songs, limit) {
  const todo = songs.filter((s) => !sounds[songKey(s)]).slice(0, limit);
  await Promise.all(Array.from({ length: 4 }, async () => { while (todo.length) await soundOf(todo.shift()); }));
}
/** Each new song costs about half a megabyte, so go easy on mobile data. */
export const allowance = () => (navigator.connection?.saveData || navigator.connection?.type === 'cellular' ? 6 : 18);

// ---- learning ----
function learn(song, w, at = Date.now()) {
  if (!song || !w) return;
  taste.events.push({ key: songKey(song), artist: song.artist || '', genre: song.genre || '', w, at });
  taste.events = taste.events.slice(-3000);
  save();
  soundOf(song).then(() => emit('taste'));
}
on('heard', (listen) => {
  learn(listen.song, weigh(listen), listen.at);
  if (!note(diary, listen, listen.at)) return;
  kv.set('plays', diary).catch(() => {});
  emit('stats');
});
on('saved', ({ song, mine }) => learn(song, mine ? 1.5 : 1));
export function notForMe(song) { learn(song, -2); }
export function forget() { taste = { events: [], seen: {}, since: Date.now(), picked: [] }; save(); emit('taste'); }

// ---- top songs ----
export const topOf = (period) => tally(diary, PERIODS[period][1]);
export const playsForBackup = () => ({ songs: Object.fromEntries(Object.entries(diary.songs).filter(([, s]) => s.src !== 'file')), days: diary.days });
export function restorePlays(other) { mergeDiary(diary, other); kv.set('plays', diary).catch(() => {}); emit('stats'); }
export function clearPlays() { diary = emptyDiary(); kv.set('plays', diary).catch(() => {}); emit('stats'); }

/** What has been learned, for showing to the listener. */
export function summary() {
  const now = current();
  return { sound: average(now), artists: favourites(now).slice(0, 3), listens: taste.events.length, studied: Object.keys(sounds).length };
}

// ---- suggesting ----
const lead = (s) => (s.artist || '').split(/,|&|;| feat\.? | x /i)[0].trim();

function favourites(now) {
  const points = new Map(), names = new Map();
  const give = (song, n) => { const a = lead(song), k = a.toLowerCase(); if (a) { names.set(k, a); points.set(k, (points.get(k) || 0) + n); } };
  // Plays this week count five times as much as plays from months ago.
  favoured(diary, taste.since).forEach(({ song, points: n }) => give(song, 2 * n));
  taste.picked.forEach((artist) => give({ artist }, 3));
  state.history.slice(0, 60).forEach((x) => x.at > taste.since && give(x.song, 0.3));
  state.playlists.forEach((p) => p.songIds.forEach((id) => state.songs[id] && give(state.songs[id], p.id === 'mine' ? 1.5 : 1)));
  for (const [k, n] of points) points.set(k, Math.sqrt(n) * (1 + 1.5 * (now.artists.get(k) || 0)));
  return [...points].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([k]) => names.get(k));
}

/** Songs already saved are a sign of taste too, so count a sample of them until there are enough listens. */
async function withLibrary() {
  const own = shuffled(Object.values(state.songs));
  if (taste.events.length < 40) await study(own, 5);
  const now = Date.now();
  const hints = own.map((s) => ({ key: songKey(s), artist: '', genre: s.genre || '', w: isMine(s.id) ? 0.6 : 0.4, at: now - 10 * 86400e3 }));
  return profile([...hints.filter((x) => sounds[x.key]), ...chosen(), ...taste.events], sounds);
}

export const byArtist = (artist, near, count = 5) => music.searchSongs(artist, { attribute: 'artistTerm', limit: count > 5 ? 25 : 12 })
  .then((songs) => shuffled(songs.filter((s) => s.artist.toLowerCase().includes(artist.toLowerCase()))).slice(0, count).map((song) => ({ song, near })))
  .catch(() => []);

function pack(list) {
  return list.map(({ song, f, surprise }) => ({ ...song, sound: f || null, surprise }));
}

export const topArtists = (n) => favourites(current()).slice(0, n);
export const knownSound = (song) => sounds[songKey(song)] || null;
/** Orders candidates by taste. Takes { song, near } and returns songs. */
export const rank = (list, options) => pack(arrange(list.map((c) => ({ ...c, f: knownSound(c.song) })), current(), options));

/** Songs that would fit a playlist: like its sound, from its artists and ones close to them. */
export async function fitting(songs, limit = 12) {
  await study(shuffled(songs), 5);
  const known = songs.map(knownSound).filter(Boolean);
  const mean = (k) => known.reduce((n, f) => n + f[k], 0) / known.length;
  const base = known.length ? Object.fromEntries(['bpm', 'beat', 'bass', 'bright', 'tone', 'energy'].map((k) => [k, mean(k)])) : null;
  const count = new Map();
  songs.forEach((s) => lead(s) && count.set(lead(s), (count.get(lead(s)) || 0) + 1));
  const top = [...count].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([a]) => a);
  const near = shuffled([...new Set((await Promise.all(top.map((a) => music.related(a).catch(() => [])))).flat())].filter((a) => !count.has(a))).slice(0, 4);
  const lists = await Promise.all([...top.map((a) => byArtist(a, 0.8)), ...near.map((a) => byArtist(a, 1))]);
  const have = new Set(songs.map(songKey));
  const pool = lists.flat().filter(({ song }) => { const k = songKey(song); return !have.has(k) && have.add(k); });
  await study(pool.map((c) => c.song), Math.min(12, allowance()));
  return rank(pool, { limit, base });
}

/** Suggestions for the home page. Empty until there's something to go on. */
export async function recommend() {
  const known = new Set([...Object.values(state.songs), ...state.history.map((x) => x.song)].map(songKey));
  const first = favourites(current());
  if (!first.length) return { because: [], songs: [] };
  const now = await withLibrary();
  const top = favourites(now).slice(0, 12);
  // Small artists may have no related list, so ask about a few and keep three that do.
  const answers = await Promise.all([top[0], ...shuffled(top.slice(1)).slice(0, 5)].map(async (a) => [a, await music.related(a).catch(() => [])]));
  const useful = answers.filter(([, list]) => list.length).slice(0, 3);
  const mine = new Set(top.map((a) => a.toLowerCase()));
  const liked = (a) => (now.artists.get(a.toLowerCase()) || 0) > -0.2;
  const artists = [...new Set(useful.flatMap(([, list]) => shuffled(list.filter((a) => !mine.has(a.toLowerCase()) && liked(a)).slice(0, 8)).slice(0, 2)))];
  const lists = await Promise.all([
    ...artists.map((a) => byArtist(a, 1)),
    ...top.slice(0, 2).map((a) => byArtist(a, 0.6)),
    music.chart().then(({ songs }) => music.enrich(songs)).then((songs) => songs.map((song) => ({ song, near: 0 }))).catch(() => []),
  ]);
  const pool = lists.flat().filter(({ song }) => { const k = songKey(song); return !known.has(k) && known.add(k); })
    .map((c) => ({ ...c, seen: taste.seen[songKey(c.song)] || 0 }));
  // Listen to the likeliest ones, then rank again knowing how they sound.
  const guess = [...pool].sort((a, b) => score({ ...b, f: sounds[songKey(b.song)] }, now).total - score({ ...a, f: sounds[songKey(a.song)] }, now).total);
  await study(guess.map((c) => c.song), allowance());
  const ranked = arrange(pool.map((c) => ({ ...c, f: sounds[songKey(c.song)] })), now, { limit: 40 });
  ranked.slice(0, 12).forEach(({ song }) => { const k = songKey(song); taste.seen[k] = (taste.seen[k] || 0) + 1; });
  const keys = Object.keys(taste.seen);
  if (keys.length > 1500) keys.slice(0, 500).forEach((k) => delete taste.seen[k]);
  save();
  return { because: (useful.length ? useful : answers.slice(0, 1)).map(([a]) => a), songs: pack(ranked), sound: average(now) };
}

/** Songs that sound like this one and suit the listener. `clips` allows songs that may only have a preview. */
export async function similar(song, limit = 6, clips = music.hasKey()) {
  if (!clips || song.src === 'audius') return music.freeSimilar(song, limit * 2);
  const artist = lead(song);
  const [base, near] = await Promise.all([soundOf(song), artist ? music.related(artist).catch(() => []) : []]);
  const lists = await Promise.all([artist && byArtist(artist, 0.7), ...shuffled(near.slice(0, 10)).slice(0, 4).map((a) => byArtist(a, 1))].filter(Boolean));
  const recent = new Set([song, ...state.history.slice(0, 25).map((x) => x.song)].map(songKey));
  const pool = lists.flat().filter((c) => { const k = songKey(c.song); return !recent.has(k) && recent.add(k); });
  await study(shuffled(pool).map((c) => c.song), Math.min(12, allowance()));
  const list = arrange(pool.map((c) => ({ ...c, f: sounds[songKey(c.song)] })), current(), { limit, base });
  return pack(list);
}

/** Puts earlier suggestions in a new order for what has been learned since, without fetching anything. */
export const rearrange = (songs) => pack(arrange(songs.map((song) => ({ song, f: sounds[songKey(song)] || song.sound, near: 0.5 })), current(), { limit: 40 }));

/** Puts suggested songs that are still waiting back in order after something new is learned. */
export function reorder(songs) {
  const now = current();
  const value = new Map(songs.map((s) => [s, score({ song: s, f: sounds[songKey(s)] }, now).total]));
  return [...songs].sort((a, b) => value.get(b) - value.get(a));
}
