// Playlists that make and refresh themselves: charts for everyone, and mixes for this listener.
// Charts refresh every 3 hours, mixes each day, weekly finds each Monday.

import { state, kv, emit } from './store.js';
import { songKey } from './parse.js';
import { shuffled } from './queue.js';
import { arrange, artistsOf, VIBES } from './taste.js';
import { dayOf } from './stats.js';
import { trendingOf, genresOf, movesOf, groupArtists } from './charts.js';
import * as music from './sources.js';
import * as discover from './discover.js';

// A list: { id, group: 'charts' | 'you', name, big, small, note, songs, at, hue, art, ranked?, moves? }
let charts = {}; // country or 'world' -> { at, day, songs, facts, kind, before }
let mixes = { day: 0, week: 0, lists: [], pool: [] };
export let building = false;

const HOUR = 3600e3;
const weekOf = (day) => Math.floor((day + 3) / 7); // weeks start on Monday
const placeName = (code) => { try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase()); } catch { return code.toUpperCase(); } };

export async function loadLists() {
  charts = await kv.get('charts').catch(() => null) || {};
  mixes = await kv.get('mixes').catch(() => null) || mixes;
}

// ---- charts ----
async function refreshChart(where) {
  const old = charts[where];
  if (old && Date.now() - old.at < 3 * HOUR) return false;
  const { songs, facts, kind } = await music.chart(where);
  if (!songs.length) return false;
  const full = await music.enrich(songs.slice(0, 200)).catch(() => songs); // adds clips and lengths
  const day = dayOf(Date.now());
  // Movement compares with the last chart from an earlier day.
  const before = !old ? null : old.day === day ? old.before : day - old.day <= 7 ? old.songs.map((s) => s.id) : null;
  charts[where] = { at: Date.now(), day, songs: full, facts, kind, before };
  return true;
}

let charting = null, retried = false;
export function refreshCharts() {
  const asked = state.settings.country;
  charting ||= (async () => {
    const wanted = [state.settings.country, 'world'];
    for (const where of wanted) { // one after the other, and the listener's own country first
      if (!await refreshChart(where).catch(() => false)) continue;
      for (const key of Object.keys(charts)) if (!wanted.includes(key)) delete charts[key];
      kv.set('charts', charts).catch(() => {});
      emit('lists');
    }
    if (!charts.world && !retried) { retried = true; setTimeout(refreshCharts, 20e3); }
  })().finally(() => {
    charting = null;
    if (state.settings.country !== asked) refreshCharts(); // the country was changed meanwhile
  });
  return charting;
}

const GENRES = { 'Regional Indian': 'Punjabi and regional', 'Hip-Hop/Rap': 'Hip-hop' };
const HUES = {
  trending: 18, global50: 268, top100: 340, 'trending-world': 200, 'genre-bollywood': 150, 'genre-regional-indian': 44, 'genre-pop': 312, 'genre-tamil': 95,
  'mix-1': 212, 'mix-2': 152, 'mix-3': 285, finds: 40, repeat: 345, back: 24, 'vibe-energy': 12, 'vibe-bass': 262, 'vibe-chill': 190, 'vibe-happy': 48, 'vibe-moody': 232,
};
const hueOf = (id) => HUES[id] ?? [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);

export const hasHoliday = (list) => list.songs.some((s) => list.facts?.[s.id]?.xmas) || list.hidden > 0;

export function chartLists() {
  const out = [];
  const add = (where, id, name, big, small, note, pick, extra = {}) => {
    const c = charts[where];
    if (!c) return;
    const kept = state.settings.holiday ? c.songs : c.songs.filter((s) => !c.facts[s.id]?.xmas);
    const moves = movesOf(c.songs.map((s) => s.id), c.before);
    const songs = pick(kept, c.facts, moves);
    if (songs.length < 5) return;
    out.push({ id, group: 'charts', name, big, small, note, songs, at: c.at, facts: c.facts, hidden: extra.ranked ? c.songs.length - kept.length : 0, ...extra, ...(extra.ranked && { moves }) });
  };
  const { country } = state.settings, place = placeName(country), kind = charts[country]?.kind || 'Most played';
  add(country, 'trending', `Trending now: ${place}`, 'Trending', place, 'New releases doing best right now.', trendingOf);
  add('world', 'global50', 'Global 50', 'Global 50', 'Worldwide', 'Most played worldwide, combined from the charts of up to 10 big countries.', (s) => s.slice(0, 50), { ranked: true });
  add(country, 'top100', `Top 100: ${place}`, 'Top 100', place, `${kind} songs in ${place}.`, (s) => s.slice(0, 100), { ranked: true });
  add('world', 'trending-world', 'Trending now: Global', 'Trending', 'Worldwide', 'New releases doing best around the world.', trendingOf);
  const c = charts[country];
  if (c) {
    for (const [genre, songs] of genresOf(c.songs, c.facts).slice(0, 4)) {
      const label = GENRES[genre] || genre;
      add(country, `genre-${genre.toLowerCase().replace(/[^a-z]+/g, '-')}`, `${label} hits`, label, `Hits in ${place}`, `The ${label} songs on ${place}'s chart.`, () => songs);
    }
  }
  return dress(out);
}

/** Gives each list its own colour, and a cover no other list is using. */
function dress(lists) {
  const used = new Set();
  return lists.map((list) => {
    const cover = list.songs.find((s) => s.art && !used.has(s.art) && !list.facts?.[s.id]?.xmas) || list.songs[0];
    used.add(cover.art);
    return { ...list, art: cover.art, hue: hueOf(list.id) };
  });
}

// ---- made for you ----
let lastSearch = 0;
/** Apple's search allows about 20 questions a minute, so mixes take their time in the background. */
async function songsBy(artist, near, count) {
  const wait = lastSearch + 2200 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastSearch = Date.now();
  return discover.byArtist(artist, near, count);
}

export const mixLists = () => {
  const more = [];
  const played = (id, name, big, note, rows) => rows.length >= 5 && more.push({ id, group: 'you', name, big, small: 'Your plays', note, songs: rows.slice(0, 40).map((r) => r.song), at: Math.max(...rows.map((r) => r.last)) });
  const month = discover.topOf('month').songs, lately = new Set(month.map((r) => r.key));
  played('repeat', 'On repeat', 'On repeat', 'What you\'ve played most in the last 30 days.', month.filter((r) => r.plays > 1));
  played('back', 'Old favourites', 'Old favourites', 'Songs you loved this year but haven\'t played for a month.', discover.topOf('year').songs.filter((r) => r.plays > 1 && !lately.has(r.key)));
  return dress([...mixes.lists, ...more]);
};

export const allLists = () => [...mixLists(), ...chartLists()];
export const findList = (id) => allLists().find((l) => l.id === id);

const unique = (songs, seen = new Set()) => songs.filter((s) => { const k = songKey(s); return !seen.has(k) && seen.add(k); });
const plain = ({ auto, surprise, ...song }) => song;

/** Makes the mixes when it's a new day, or at once with `again`. */
export async function refreshMixes(again = false) {
  const day = dayOf(Date.now()), week = weekOf(day);
  if (building || (!again && mixes.day === day && mixes.country === state.settings.country)) return;
  const top = discover.topArtists(12);
  if (!top.length) {
    if (mixes.lists.length) { mixes = { day: 0, week: 0, lists: [], pool: [] }; kv.set('mixes', mixes).catch(() => {}); emit('lists'); }
    return;
  }
  building = true;
  emit('lists');
  const made = new Map(), uses = new Map(); // how many of today's lists a song is in
  const at = Date.now();
  // Finished lists take the place of yesterday's one by one.
  const spread = (c) => ({ ...c, seen: 3 * (uses.get(songKey(c.song)) || 0) });
  const put = (list) => {
    list.songs.forEach((s) => uses.set(songKey(s), (uses.get(songKey(s)) || 0) + 1));
    made.set(list.id, { group: 'you', at, ...list, songs: list.songs.map(plain) });
    mixes = { ...mixes, lists: [...made.values(), ...mixes.lists.filter((l) => !made.has(l.id))] };
    emit('lists');
  };
  try {
    const own = unique([...Object.values(state.songs), ...discover.topOf('year').songs.map((r) => r.song), ...state.history.map((x) => x.song)]).filter((s) => s.src !== 'file');
    const known = new Set(own.map(songKey));
    const related = new Map(await Promise.all(top.slice(0, 8).map(async (a) => [a, await music.related(a).catch(() => [])])));
    const groups = groupArtists(top, related);
    let found = [];
    for (const [i, { lead, mine, near }] of groups.entries()) {
      const guests = shuffled(near.slice(0, 9)).slice(0, mine.length ? 3 : 4);
      const names = [lead, ...mine, ...guests].map((a) => a.toLowerCase());
      const fresh = [];
      for (const a of [lead, ...mine, ...guests]) fresh.push(...await songsBy(a, guests.includes(a) ? 1 : 0.7, 8));
      found.push(...fresh);
      const loved = shuffled(own.filter((s) => artistsOf(s.artist).some((a) => names.includes(a)))).slice(0, 12).map((song) => ({ song, near: 0.8 }));
      const seen = new Set();
      const pool = [...loved, ...fresh].filter(({ song }) => { const k = songKey(song); return !seen.has(k) && seen.add(k); });
      const songs = discover.rank(pool, { limit: 30 });
      if (songs.length >= 8) put({ id: `mix-${i + 1}`, name: `${lead} mix`, big: lead, small: 'Mix for today', note: `With ${[...mine, ...guests].slice(0, 3).join(', ') || 'more of their songs'}.`, songs });
    }
    // Everything seen lately, for lists picked by sound and for songs you don't know yet.
    const chart = (charts[state.settings.country]?.songs || []).filter((s) => !charts[state.settings.country].facts[s.id]?.xmas).map((song) => ({ song, near: 0 }));
    const seen = new Set();
    const pool = [...found, ...own.map((song) => ({ song, near: 0.8 })), ...mixes.pool, ...chart].filter(({ song }) => { const k = songKey(song); return !seen.has(k) && seen.add(k); });
    await discover.study(discover.rank(pool, { limit: 60 }), discover.allowance());
    if (mixes.week !== week || again || !mixes.lists.some((l) => l.id === 'finds')) {
      const mineNow = new Set(top.map((a) => a.toLowerCase()));
      const finds = discover.rank(pool.filter(({ song }) => !known.has(songKey(song)) && !artistsOf(song.artist).some((a) => mineNow.has(a))).map(spread), { limit: 30 });
      if (finds.length >= 10) { put({ id: 'finds', name: 'Weekly finds', big: 'Weekly finds', small: 'New every Monday', note: 'Songs and artists you haven\'t played here yet.', songs: finds }); mixes.week = week; }
    } else made.set('finds', mixes.lists.find((l) => l.id === 'finds'));
    const heard = pool.map((c) => ({ ...c, f: discover.knownSound(c.song) })).filter((c) => c.f);
    for (const [id, [label, fits]] of Object.entries(VIBES)) {
      const songs = discover.rank(heard.filter((c) => fits(c.f)).map(spread), { limit: 25 });
      if (songs.length >= 8) put({ id: `vibe-${id}`, name: `${label} mix`, big: label, small: 'Picked by sound', note: `${label} songs that suit you, measured from how they sound.`, songs });
    }
    if (!made.size) return; // offline: keep yesterday's and try again later
    mixes = { ...mixes, day, country: state.settings.country, lists: [...made.values()], pool: unique(found.map((c) => c.song).concat(mixes.pool.map((c) => c.song))).slice(0, 300).map((song) => ({ song, near: 0.6 })) };
    await kv.set('mixes', mixes).catch(() => {});
  } finally {
    building = false;
    emit('lists');
  }
}

export function clearMixes() {
  mixes = { day: 0, week: 0, lists: [], pool: [] };
  kv.set('mixes', mixes).catch(() => {});
  emit('lists');
}
