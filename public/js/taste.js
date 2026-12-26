// Learns what someone likes from what they finish, skip, repeat and save, and ranks songs by it.
// Pure logic: discover.js feeds it and shows the results.

import { recency } from './stats.js';

export const artistsOf = (s) => (s || '').split(/,|&|;| feat\.? | x /i).map((a) => a.trim().toLowerCase()).filter(Boolean);

/** What one listen says, from -1 (skipped at once) to 1 (heard to the end). */
export function weigh({ heard, dur, how, preview }) {
  const part = dur ? Math.min(1, heard / dur) : 0;
  const size = preview ? 0.6 : 1; // half a minute says less than a whole song
  if (how === 'done' || part >= 0.9) return size;
  if (how === 'skip') return size * (part < 0.2 ? -1 : part < 0.5 ? -0.5 : 0.2);
  return part > 0.5 ? size * 0.5 : 0; // moved on to something else, which says little
}

/** How alike two songs sound, 0 to 1. A tempo and its double feel related, so that costs less. */
export function closeness(a, b) {
  const octave = Math.abs(Math.log2(a.bpm / b.bpm));
  const pace = Math.min(octave, Math.abs(octave - 1) + 0.15) / 0.5;
  const gaps = [[a.energy - b.energy, 1.3], [a.bass - b.bass, 1.2], [a.beat - b.beat, 0.8], [a.bright - b.bright, 0.7], [a.tone - b.tone, 0.6], [pace, 0.5]];
  const far = gaps.reduce((sum, [gap, weight]) => sum + weight * gap * gap, 0) / 5.1;
  return Math.exp(-far / (2 * 0.2 ** 2));
}

/** Turns past listens into a picture of someone's taste. This week counts most, then the month, then the year. The last two hours count extra. */
export function profile(events, sounds, now = Date.now()) {
  const artists = new Map(), genres = new Map(), points = [];
  const give = (map, key, w) => key && map.set(key, (map.get(key) || 0) + w);
  for (const e of events) {
    const age = now - e.at;
    const w = e.w * recency(age) * (age < 2 * 3600e3 ? 1.6 : 1);
    if (!w) continue;
    artistsOf(e.artist).forEach((a, i) => give(artists, a, i ? w * 0.6 : w));
    give(genres, e.genre || sounds[e.key]?.genre, w);
    if (sounds[e.key]) points.push({ f: sounds[e.key], w });
  }
  // Measured against the strongest one, so a year of listening doesn't make every artist a favourite.
  for (const map of [artists, genres]) {
    const scale = Math.max(2.5, ...[...map.values()].map((v) => Math.abs(v) / 1.5));
    for (const [k, v] of map) map.set(k, Math.tanh(v / scale));
  }
  return { artists, genres, points };
}

/** -1 to 1 for how a sound fits, and how sure that is. Several different tastes can sit side by side. */
export function soundFit(f, { points }) {
  let pull = 0, near = 0;
  for (const p of points) {
    const c = closeness(f, p.f);
    pull += p.w * c;
    near += Math.abs(p.w) * c;
  }
  return { fit: pull / (near + 0.8), sure: near / (near + 0.8) };
}

/** `near` is 0 to 1 for how related the artist is. `base` is a sound to stay close to. `seen` counts earlier showings. */
export function score({ song, f, near = 0, seen = 0 }, taste, base = null) {
  const sound = f ? soundFit(f, taste) : { fit: 0, sure: 0 };
  const known = artistsOf(song.artist).map((a) => taste.artists.get(a) || 0);
  const artist = Math.min(...known, 0) < -0.3 ? Math.min(...known) : Math.max(...known, 0);
  const total = 0.45 * sound.fit + 0.25 * (taste.genres.get(song.genre || f?.genre) || 0) + 0.2 * artist + 0.15 * near
    + (base && f ? 0.6 * closeness(f, base) : 0) - 0.1 * Math.min(5, seen) - (f ? 0 : 0.08);
  return { total, sure: sound.sure };
}

/** Best first, but mixed: few songs per artist, no run of songs that sound the same, and every fifth one a gentle surprise. */
export function arrange(list, taste, { limit = 20, base = null } = {}) {
  const left = list.map((c) => ({ ...c, ...score(c, taste, base) }));
  const out = [], used = new Map();
  while (left.length && out.length < limit) {
    const surprise = !base && out.length % 5 === 4;
    const worth = (c) => {
      const again = Math.max(0, ...artistsOf(c.song.artist).map((a) => used.get(a) || 0));
      const same = c.f ? Math.max(0, ...out.slice(-3).map((o) => (o.f ? closeness(o.f, c.f) - 0.8 : 0))) : 0;
      return c.total + (surprise ? 0.45 * (1 - c.sure) : 0) - 0.3 * again - 0.5 * same;
    };
    let best = 0;
    for (let i = 1; i < left.length; i++) if (worth(left[i]) > worth(left[best])) best = i;
    const [pick] = left.splice(best, 1);
    artistsOf(pick.song.artist).forEach((a) => used.set(a, (used.get(a) || 0) + 1));
    out.push({ ...pick, surprise });
  }
  return out;
}

const TRAITS = {
  bass: ['light bass', 'heavy bass'], energy: ['calm', 'high energy'], beat: ['loose beat', 'strong beat'], tone: ['moody', 'uplifting'], bright: ['warm sound', 'bright sound'],
};
/** The two things that stand out most, such as ['heavy bass', 'moody']. */
export function traits(f) {
  return Object.entries(TRAITS).map(([k, words]) => ({ far: Math.abs(f[k] - 0.5), word: words[f[k] > 0.5 ? 1 : 0] }))
    .filter((t) => t.far > 0.14).sort((a, b) => b.far - a.far).slice(0, 2).map((t) => t.word);
}

export const VIBES = {
  energy: ['High energy', (f) => f.energy > 0.66],
  bass: ['Heavy bass', (f) => f.bass > 0.68],
  chill: ['Chill', (f) => f.energy < 0.5],
  happy: ['Feel-good', (f) => f.tone > 0.58 && f.energy > 0.45],
  moody: ['Moody', (f) => f.tone < 0.42],
};

/** The average sound of what someone likes, or null until a few songs are known. */
export function average({ points }) {
  const good = points.filter((p) => p.w > 0);
  if (good.length < 3) return null;
  const total = good.reduce((n, p) => n + p.w, 0);
  const mean = (k) => good.reduce((n, p) => n + p.f[k] * p.w, 0) / total;
  return Object.fromEntries(['bpm', 'beat', 'bass', 'bright', 'tone', 'energy'].map((k) => [k, k === 'bpm' ? Math.round(mean(k)) : Math.round(mean(k) * 100) / 100]));
}
