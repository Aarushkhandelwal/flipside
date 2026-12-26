// Finds the words of a song on LRCLIB, a free community library that needs no key.

const words = (s) => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const squash = (s) => words(s).replaceAll(' ', '');

const NOISE = /[([{][^)\]}]*\b(official|video|audio|lyrics?|lyrical|visuali[sz]er|hd|4k|full song|feat|ft|featuring|with|from|remaster(ed)?|mv|slowed|reverb|sped|lo-?fi|remix|edit|mix)\b[^)\]}]*[)\]}]/gi;
/** The song's own name, without "(Official Video)", "- Remastered 2011" and the like. */
export const plainTitle = (title) => title.split('|')[0].replace(NOISE, ' ')
  .replace(/\s[-–—]\s+(from\b.*|.*\b(remaster(ed)?|version|edit|remix|mix|single|mono|stereo)\b.*)$/i, '')
  .replace(/\b(official )?(music |lyrics? |lyrical )?(video|audio)\b.*$/i, '').replace(/\s+/g, ' ').trim() || title;

const artistsOf = (s = '') => s.replace(/ - Topic$|VEVO$/i, '').split(/,|&|;|\/| x | feat\.? | ft\.? | and /i).map((a) => a.trim()).filter(Boolean);

/** What the song might be called, best guess first. Video titles often read "Artist - Song" or the reverse. */
export function namesFor(song) {
  const title = plainTitle(song.title);
  const names = [{ title, artists: artistsOf(song.artist) }];
  const parts = song.title.split('|')[0].replace(NOISE, ' ').split(/\s[-–—]\s/).map((p) => p.trim()).filter(Boolean);
  if (song.src !== 'match' && parts.length > 1) {
    const [a, b] = [parts[0], parts.slice(1).join(' - ')];
    names.unshift({ title: plainTitle(b), artists: artistsOf(a) }, { title: plainTitle(a), artists: artistsOf(b) });
  }
  return names;
}

/** The right entry among search results, or null. The name must match, and so must the artist or the exact length. */
export function pickLyrics(names, results, dur = 0) {
  const off = (r) => (dur && r.duration ? Math.abs(r.duration - dur) : 30);
  const fits = (r) => (r.plainLyrics || r.syncedLyrics || r.instrumental) && names.some((n) => {
    if (squash(plainTitle(r.trackName || '')) !== squash(n.title)) return false;
    const theirs = artistsOf(r.artistName).map(squash);
    return n.artists.some((a) => theirs.includes(squash(a))) || off(r) <= 2;
  });
  const rate = (r) => Math.min(off(r), 60) - (r.syncedLyrics ? 5 : 0) + (r.instrumental ? 40 : 0);
  return results.filter(fits).sort((a, b) => rate(a) - rate(b))[0] || null;
}

/** "[01:02.50] words" lines as [{ at, text }]. */
export function parseTimed(text) {
  const lines = [];
  for (const line of (text || '').split(/\r?\n/)) {
    const stamps = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const said = line.replace(/\[[^\]]*\]/g, '').trim();
    for (const [, m, s] of stamps) lines.push({ at: Number(m) * 60 + Number(s), text: said });
  }
  return lines.sort((a, b) => a.at - b.at);
}

async function ask(params) {
  let res;
  try {
    res = await fetch(`https://lrclib.net/api/search?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(12000) });
  } catch {
    throw new Error('Couldn\'t load lyrics. Check your internet and try again.');
  }
  if (!res.ok) throw new Error('The lyrics service had a problem. Try again in a minute.');
  return res.json();
}

const found = new Map();
/** { lines, timed, dur, instrumental } or null when nobody has added this song's words. */
export async function findLyrics(song, dur = song.dur) {
  if (found.has(song.id)) return found.get(song.id);
  const names = namesFor(song);
  const asks = names.flatMap((n) => [...n.artists.slice(0, 2).map((a) => ({ track_name: n.title, artist_name: a })), { track_name: n.title }]);
  let hit = null, trouble = null;
  for (let i = 0; i < asks.length && !hit; i += 3) {
    const answers = await Promise.all(asks.slice(i, i + 3).map((q) => ask(q).catch((err) => { trouble = err; return []; })));
    hit = pickLyrics(names, answers.flat(), dur);
  }
  if (!hit && trouble) throw trouble;
  const timed = parseTimed(hit?.syncedLyrics);
  const out = hit && {
    timed, dur: hit.duration || 0, instrumental: Boolean(hit.instrumental),
    lines: hit.plainLyrics ? hit.plainLyrics.split(/\r?\n/) : timed.map((l) => l.text),
  };
  found.set(song.id, out);
  return out;
}
