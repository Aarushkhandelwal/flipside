// Talks to the music services and turns their answers into songs.
// A song: { id, src: 'youtube' | 'audius' | 'file' | 'match', ref, title, artist, art, dur }
// 'match' songs (from Spotify, charts, CSV files) are names only; a recording is found when they first play.

import { state, emit, setMatch, addTo, playlist, updatePlaylist, createPlaylist, newId, files } from './store.js';
import { songKey, parseSongList, fromFileName, readId3 } from './parse.js';
import { rank, searchText } from './match.js';
import { namesFor, plainTitle } from './lyrics.js';
import * as youtube from './youtube.js';

const APP = 'Flipside';
const AUDIUS = 'https://api.audius.co/v1';

const key = () => state.settings.ytKey;
export const hasKey = () => Boolean(key());
export const checkKey = youtube.checkKey;

async function readJson(url) {
  let res;
  try {
    res = await fetch(url);
  } catch {
    throw Object.assign(new Error('Can\'t connect. Check your internet and try again.'), { code: 'offline' });
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw Object.assign(new Error(body?.message || 'That service had a problem. Try again in a minute.'), { code: body?.error });
  return body;
}

/** The site's own small helpers, for services that don't answer browsers directly. */
const helper = (name, params) => readJson(`/api/${name}?${new URLSearchParams(params)}`);

// ---- shaping ----
const fromSpotify = (t) => ({ id: `sp:${t.id}`, src: 'match', title: t.title, artist: t.artist, art: t.art, dur: t.dur });
const fromApple = (t) => ({ id: `it:${t.id}`, src: 'match', title: t.title, artist: t.artist, art: (t.art || '').replace('100x100bb', '300x300bb'), dur: t.dur, ...(t.genre && { genre: t.genre }), ...(t.pre && { pre: t.pre }) });
const fromStore = (r) => fromApple({
  id: r.trackId, title: r.trackName, artist: r.artistName, art: r.artworkUrl100, dur: Math.round((r.trackTimeMillis || 0) / 1000), genre: r.primaryGenreName, pre: r.previewUrl,
});
export const fromVideo = (v) => ({
  id: `yt:${v.vid}`, src: 'youtube', ref: v.vid, title: v.title, artist: v.channel.replace(/ - Topic$/, ''), art: v.art, dur: v.dur, at: Date.now(),
});
const fromAudius = (t) => ({
  id: `au:${t.id}`, src: 'audius', ref: t.id, title: t.title, artist: t.user?.name || '', dur: t.duration || 0, art: t.artwork?.['480x480'] || t.artwork?.['150x150'] || '',
});

// ---- search ----
export async function searchSongs(q, extra = {}) {
  const body = await readJson(`https://itunes.apple.com/search?${new URLSearchParams({ term: q, media: 'music', entity: 'song', limit: 20, country: state.settings.country, ...extra })}`);
  const seen = new Set();
  return body.results
    .map(fromStore)
    .filter((s) => s.title && !seen.has(songKey(s)) && seen.add(songKey(s)));
}

// ---- suggestions while typing ----
/** Songs already in your playlists or history that contain every word. */
export function searchOwn(q, limit) {
  const wanted = q.toLowerCase().split(/\s+/);
  const all = [...Object.values(state.songs), ...state.history.map((x) => x.song)];
  const seen = new Set();
  return all.filter((s) => wanted.every((w) => `${s.title} ${s.artist}`.toLowerCase().includes(w)) && !seen.has(s.id) && seen.add(s.id)).slice(0, limit);
}

/** Remembers answers, because people type, delete and type again. */
const remembered = (work) => {
  const kept = new Map();
  return (q) => {
    const id = `${state.settings.country} ${q.toLowerCase()}`;
    if (!kept.has(id)) {
      if (kept.size > 200) kept.clear();
      kept.set(id, work(q).catch((err) => { kept.delete(id); throw err; }));
    }
    return kept.get(id);
  };
};
export const completions = remembered((q) => helper('suggest', { q, country: state.settings.country }));
export const quickSongs = remembered((q) => searchSongs(q, { limit: 8 }));

async function audius(path, params = {}) {
  const body = await readJson(`${AUDIUS}/${path}?${new URLSearchParams({ ...params, app_name: APP })}`);
  return (body.data || []).filter((t) => t.is_streamable !== false && t.access?.stream !== false && !t.is_delete).map(fromAudius);
}
export const searchAudius = (q, limit = 20) => audius('tracks/search', { query: q, limit });
export const trending = () => audius('tracks/trending', { limit: 20 });
export const searchYouTube = async (q) => (await youtube.search(q, key())).map(fromVideo);

export const audiusUrl = (ref) => `${AUDIUS}/tracks/${encodeURIComponent(ref)}/stream?app_name=${APP}`;

// ---- finding the recording for a song ----
const MONTH = 30 * 86400e3;

/** Returns { src, ref } ready to play. Throws { code } when there's nothing to play yet. */
export async function resolve(song) {
  if (song.src === 'audius' || song.src === 'file') return song;
  const saved = song.src === 'youtube' ? { src: 'youtube', ref: song.ref, at: song.at || 0 } : state.matches[song.id];
  if (saved?.src === 'audius') return saved;
  if (saved && Date.now() - saved.at < MONTH) return saved;
  if (saved) { // YouTube asks apps to re-check anything they've kept for a month
    const fresh = await youtube.video(saved.ref).catch((err) => {
      if (err.code === 'offline') throw err;
      return null;
    });
    if (fresh) {
      if (song.src === 'youtube') Object.assign(state.songs[song.id] || song, { title: fresh.title, at: Date.now() });
      setMatch(song.id, { src: 'youtube', ref: saved.ref });
      return { src: 'youtube', ref: saved.ref };
    }
  }
  if (!hasKey()) return withoutKey(song);
  try {
    const videos = rank(song, await youtube.search(searchText(song), key()));
    if (videos.length) {
      const match = { src: 'youtube', ref: videos[0].vid, alts: videos.slice(1, 6).map((v) => v.vid) };
      setMatch(song.id, match);
      return match;
    }
  } catch (err) {
    if (!['quota', 'bad_key', 'youtube_error'].includes(err.code)) throw err;
    emit('toast', err.message);
  }
  return withoutKey(song);
}

/** Something to hear right away: Spotify's own player for its songs, or Apple's 30-second preview. Never saved, so a better match can replace it. */
async function withoutKey(song) {
  return song.id.startsWith('sp:') ? { src: 'spotify', ref: song.id.slice(3) } : applePreview(song);
}

export async function applePreview(song) {
  if (song.pre) return { src: 'preview', ref: song.pre };
  const query = song.id.startsWith('it:')
    ? `lookup?${new URLSearchParams({ id: song.id.slice(3), country: state.settings.country })}`
    : `search?${new URLSearchParams({ term: searchText(song), media: 'music', entity: 'song', limit: 5, country: state.settings.country })}`;
  const { results = [] } = await readJson(`https://itunes.apple.com/${query}`);
  const wanted = songKey(song);
  const hit = results.find((r) => r.previewUrl && (song.id.startsWith('it:') || songKey({ title: r.trackName, artist: r.artistName }) === wanted));
  if (hit) return { src: 'preview', ref: hit.previewUrl };
  throw Object.assign(new Error(`Couldn't find "${song.title}" by itself.`), { code: 'none' });
}

/** A clip that's close enough to judge how a song sounds, even when its title is messy. Not for playing: it may be another edition. */
export async function findClip(song) {
  if (song.pre) return { ref: song.pre, genre: song.genre };
  if (song.id.startsWith('it:')) return enrich([song]).then(([s]) => ({ ref: s.pre, genre: s.genre }));
  if (/\b(remix|slowed|sped|reverb|lo-?fi|mashup|nightcore)\b/i.test(song.title)) throw new Error('A changed version sounds different from the original.');
  const names = namesFor(song);
  const [{ title, artists }] = names;
  const { results = [] } = await readJson(`https://itunes.apple.com/search?${new URLSearchParams({ term: `${artists[0] || ''} ${title}`.trim(), media: 'music', entity: 'song', limit: 8, country: state.settings.country })}`);
  const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
  const hit = results.find((r) => r.previewUrl && names.some((n) => plain(n.title) === plain(plainTitle(r.trackName)) && n.artists.some((a) => plain(r.artistName).includes(plain(a)))));
  if (!hit) throw new Error('No clip.');
  return { ref: hit.previewUrl, genre: hit.primaryGenreName };
}

/** When a video won't play here, move on to the next best one. */
export function nextAlternative(song) {
  const m = state.matches[song.id];
  if (song.src !== 'match' || !m?.alts?.length) return null;
  const [ref, ...alts] = m.alts;
  setMatch(song.id, { src: 'youtube', ref, alts });
  return state.matches[song.id];
}

// ---- importing ----
const fetchPlaylist = ({ service, id }) => (service === 'spotify' ? helper('spotify', { kind: 'playlist', id }) : youtube.playlist(id, key()));

export async function importPlaylist(link) {
  const existing = state.playlists.find((p) => p.source?.id === link.id);
  if (existing) return { playlist: existing, added: await syncPlaylist(existing) };
  const data = await fetchPlaylist(link);
  const songs = data.songs.map(link.service === 'spotify' ? fromSpotify : fromVideo);
  const p = createPlaylist(data.name, {
    art: data.art, source: { service: link.service, id: link.id }, seen: songs.map((s) => s.id), total: data.total, shown: data.shown, syncedAt: Date.now(),
  });
  return { playlist: p, added: addTo(p.id, songs) };
}

/** Adds anything new. Songs the listener removed here stay removed. */
export async function syncPlaylist(p) {
  const data = await fetchPlaylist(p.source);
  if (!playlist(p.id)) return 0; // deleted while we were asking
  const songs = data.songs.map(p.source.service === 'spotify' ? fromSpotify : fromVideo);
  const seen = new Set(p.seen);
  const fresh = songs.filter((s) => !seen.has(s.id));
  for (const s of songs) if (state.songs[s.id]) Object.assign(state.songs[s.id], s);
  updatePlaylist(p.id, { seen: [...seen, ...fresh.map((s) => s.id)], total: data.total, shown: data.shown, art: data.art || p.art, syncedAt: Date.now() });
  return addTo(p.id, fresh);
}

export async function songFromLink(link) {
  return link.service === 'spotify'
    ? fromSpotify(await helper('spotify', { kind: 'track', id: link.id }))
    : fromVideo(await youtube.video(link.id));
}

export async function importList(file, target) {
  const songs = parseSongList(await file.text());
  if (!songs.length) throw new Error('No songs found in that file. It needs a heading row with "Track Name" and "Artist Name", or lines like "Artist - Song".');
  const p = target || createPlaylist(file.name.replace(/\.[^.]+$/, '').replace(/_/g, ' '));
  const added = addTo(p.id, songs);
  if (p.source) updatePlaylist(p.id, { seen: [...new Set([...p.seen, ...songs.map((s) => s.id)])] });
  return { playlist: p, added };
}

function readDuration(blob) {
  return new Promise((done) => {
    const a = new Audio();
    const url = URL.createObjectURL(blob);
    const finish = (value) => { clearTimeout(timer); URL.revokeObjectURL(url); done(value); };
    const timer = setTimeout(() => finish(0), 4000);
    a.preload = 'metadata';
    a.onloadedmetadata = () => finish(Number.isFinite(a.duration) ? Math.round(a.duration) : 0);
    a.onerror = () => finish(-1);
    a.src = url;
  });
}

const toDataUrl = async (blob) => {
  try {
    const bmp = await createImageBitmap(blob);
    const size = 300, scale = size / Math.min(bmp.width, bmp.height);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    c.getContext('2d').drawImage(bmp, (size - bmp.width * scale) / 2, (size - bmp.height * scale) / 2, bmp.width * scale, bmp.height * scale);
    return c.toDataURL('image/jpeg', 0.8);
  } catch { return ''; }
};

export async function importAudio(list, target = 'mine') {
  const songs = [], bad = [];
  for (const file of list) {
    const dur = await readDuration(file);
    if (dur < 0) { bad.push(file.name); continue; }
    const tags = readId3(await file.slice(0, 3 * 1024 * 1024).arrayBuffer());
    const guess = fromFileName(file.name);
    const id = `f:${newId()}`;
    await files.set(id, file);
    songs.push({ id, src: 'file', ref: id, title: tags.title || guess.title, artist: tags.artist || guess.artist, dur, art: tags.picture ? await toDataUrl(tags.picture) : '' });
  }
  return { added: addTo(target, songs), bad };
}

// ---- what suggestions are made from ----
export const related = (artist) => helper('related', { artist });

/** Chart entries are only names. This adds their genre, length and clip, in one request. */
export async function enrich(songs) {
  const ids = songs.filter((s) => s.id.startsWith('it:')).map((s) => s.id.slice(3));
  if (!ids.length) return songs;
  const { results = [] } = await readJson(`https://itunes.apple.com/lookup?${new URLSearchParams({ id: ids.join(), country: state.settings.country })}`);
  const full = new Map(results.filter((r) => r.trackId).map((r) => [`it:${r.trackId}`, fromStore(r)]));
  return songs.map((s) => full.get(s.id) || s);
}

/** Free full songs near this one, for listeners without a key. */
export async function freeSimilar(song, limit) {
  if (song.src === 'audius') return (await audius(`tracks/${encodeURIComponent(song.ref)}/related`, { limit })).filter((s) => s.id !== song.id);
  const artist = (song.artist || '').split(/,|&|;| feat\.? | x /i)[0].trim();
  const found = artist ? await searchAudius(artist, limit).catch(() => []) : [];
  return found.length ? found : (await trending()).slice(0, limit);
}

const recentCharts = new Map();
/** Most played songs in a country or the 'world', kept for ten minutes. */
export function chart(country = state.settings.country) {
  const kept = recentCharts.get(country);
  if (kept && Date.now() - kept.at < 10 * 60e3) return kept.work;
  const work = readChart(country).catch((err) => { recentCharts.delete(country); throw err; });
  recentCharts.set(country, { at: Date.now(), work });
  return work;
}

/** Falls back to iTunes best sellers when a country's chart is unavailable. */
async function readChart(country) {
  const facts = {};
  try {
    const songs = (await helper('chart', { country })).map((s) => {
      facts[`it:${s.id}`] = { out: s.out, genres: s.genres, ...(s.xmas && { xmas: true }) };
      return fromApple(s);
    });
    return { songs, facts, kind: 'Most played' };
  } catch (err) {
    if (country === 'world') throw err;
    const body = await readJson(`https://itunes.apple.com/${country}/rss/topsongs/limit=100/json`);
    const songs = [].concat(body.feed?.entry || []).map((e) => fromApple({
      id: e.id.attributes['im:id'], title: e['im:name'].label, artist: e['im:artist'].label, dur: 0,
      art: e['im:image'].at(-1).label.replace(/170x170bb\.png/, '100x100bb.jpg'),
    }));
    return { songs, facts, kind: 'Best selling' };
  }
}
