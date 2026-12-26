// Counts what was played, day by day, and works out the top songs. Pure logic: discover.js stores the diary.
// The diary: { songs: { key: song }, days: { dayNumber: { key: [plays, seconds, lastPlayedAt] } } }

import { songKey } from './parse.js';

const DAY = 86400e3;
export const PERIODS = { week: ['This week', 7], month: ['This month', 30], year: ['This year', 365] };

/** The listener's own calendar day, as a number. */
export const dayOf = (at) => { const d = new Date(at); return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY); };

/** How much something from `age` milliseconds ago should steer suggestions: this week most, then the month, then the year. */
export const recency = (age) => (age < 7 * DAY ? 1 : age < 30 * DAY ? 0.5 : age < 365 * DAY ? 0.2 : 0);

/** A play is half a minute of a song, or all of something shorter. */
export const isPlay = ({ heard, dur, how }) => heard >= 30 || (how === 'done' && heard >= Math.min(20, (dur || 30) * 0.6));

export const emptyDiary = () => ({ songs: {}, days: {} });

/** Adds one listen. Returns false when it was too short to count. */
export function note(diary, listen, at = Date.now()) {
  if (!isPlay(listen)) return false;
  const key = songKey(listen.song), today = dayOf(at);
  const { auto, sound, surprise, addedAt, ...song } = listen.song;
  diary.songs[key] = song;
  const day = diary.days[today] ||= {};
  const [n, seconds] = day[key] || [0, 0];
  day[key] = [n + 1, seconds + Math.round(listen.heard), at];
  const old = Object.keys(diary.days).filter((d) => d <= today - 366);
  if (old.length) {
    old.forEach((d) => delete diary.days[d]);
    const used = new Set(Object.values(diary.days).flatMap(Object.keys));
    Object.keys(diary.songs).forEach((k) => used.has(k) || delete diary.songs[k]);
  }
  return true;
}

/** Top songs and artists over the last `length` days, today included. */
export function tally(diary, length, now = Date.now()) {
  const today = dayOf(now), songs = new Map(), artists = new Map();
  let plays = 0, seconds = 0;
  for (const [day, list] of Object.entries(diary.days)) {
    if (day <= today - length || day > today) continue;
    for (const [key, [n, s, at]] of Object.entries(list)) {
      const song = diary.songs[key];
      if (!song) continue;
      const row = songs.get(key) || { key, song, plays: 0, seconds: 0, last: 0 };
      row.plays += n; row.seconds += s; row.last = Math.max(row.last, at);
      songs.set(key, row);
      plays += n; seconds += s;
      for (const name of new Set((song.artist || '').split(/,|&|;/).map((a) => a.trim()).filter(Boolean))) {
        const a = artists.get(name.toLowerCase()) || { name, plays: 0, seconds: 0, last: 0 };
        a.plays += n; a.seconds += s; a.last = Math.max(a.last, at);
        artists.set(name.toLowerCase(), a);
      }
    }
  }
  const best = (map) => [...map.values()].sort((a, b) => b.plays - a.plays || b.seconds - a.seconds || b.last - a.last);
  return { songs: best(songs), artists: best(artists), plays, seconds };
}

/** Every played song with one number: plays this week count fully, older ones less. `since` leaves out anything earlier. */
export function favoured(diary, since = 0, now = Date.now()) {
  const today = dayOf(now), out = new Map();
  for (const [day, list] of Object.entries(diary.days)) {
    const worth = recency((today - day) * DAY);
    for (const [key, [n, , at]] of Object.entries(list)) if (worth && at > since) out.set(key, (out.get(key) || 0) + n * worth);
  }
  return [...out].filter(([key]) => diary.songs[key]).map(([key, points]) => ({ song: diary.songs[key], points }));
}

/** Joins a diary from another device. Loading the same file twice changes nothing. */
export function mergeDiary(diary, other) {
  if (!other || typeof other.songs !== 'object' || typeof other.days !== 'object') return;
  for (const [day, list] of Object.entries(other.days || {})) {
    if (!/^\d+$/.test(day)) continue;
    for (const [key, row] of Object.entries(list || {})) {
      const song = other.songs?.[key];
      if (!song?.title || !Array.isArray(row) || !row.every(Number.isFinite)) continue;
      const mine = (diary.days[day] ||= {})[key] || [0, 0, 0];
      diary.days[day][key] = [0, 1, 2].map((i) => Math.max(mine[i], row[i] || 0));
      diary.songs[key] ||= song;
    }
  }
}
