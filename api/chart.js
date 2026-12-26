// GET /api/chart?country=in    -> the 100 most played songs on Apple Music there
// GET /api/chart?country=world -> many countries' charts combined, since Apple doesn't publish a worldwide one
import { Problem, get, respond } from '../lib/respond.js';

export const WORLD = 'us in gb br mx de fr id au ca'.split(' ');
const XMAS = /christmas|under(neath)? the tree|my only wish|make gravy|mary's boy child|é natal|holidays are coming|carol of the bells|cold outside|rockin.? around|fairytale of new york|holly jolly|drummer boy|feliz navidad|xmas|santa|jingle|sleigh|navidad|snowman|let it snow|mistletoe|rudolph|reindeer|winter wonderland|feliz natal|weihnacht|noël/i;

const kept = new Map(); // country -> { at, songs }, so a busy moment at Apple isn't noticed
const HOUR = 3600e3;
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

async function read(country) {
  const old = kept.get(country);
  if (old && Date.now() - old.at < 3 * HOUR) return old.songs;
  const songs = await ask(country);
  if (songs.length) kept.set(country, { at: Date.now(), songs });
  return songs;
}

/** Apple turns away quick bursts, so refusals are tried again after a pause, until `until`. */
async function patiently(country, until) {
  for (let pause = 500; ; pause += 400) {
    try {
      return await read(country);
    } catch (err) {
      if (Date.now() + pause > until) {
        const old = kept.get(country);
        if (old && Date.now() - old.at < 24 * HOUR) return old.songs;
        throw err;
      }
      await nap(pause);
    }
  }
}

async function ask(country) {
  const res = await get(`https://rss.marketingtools.apple.com/api/v2/${country}/music/most-played/100/songs.json`);
  if (!res.ok) throw new Problem(502, 'chart_error', 'The chart isn\'t available right now.');
  const body = await res.json();
  return (body.feed?.results || []).map((s) => {
    const genres = (s.genres || []).filter((g) => g.genreId !== '34');
    const xmas = genres.some((g) => g.genreId === '8') || XMAS.test(s.name);
    return { id: s.id, title: s.name, artist: s.artistName, art: s.artworkUrl100, dur: 0, genre: genres[0]?.name || '', genres: genres.map((g) => g.name), out: s.releaseDate || '', ...(xmas && { xmas }) };
  });
}

/** A song scores for its place in each country, so being high in many places wins. */
export function combine(charts) {
  const all = new Map();
  for (const chart of charts) {
    chart.forEach((song, i) => {
      const key = `${song.title.replace(/[([].*/, '').trim() || song.title}|${song.artist.split(/,|&/)[0].trim()}`.toLowerCase();
      const entry = all.get(key) || { song, points: 0 };
      entry.points += 1 / (i + 10);
      entry.xmas ||= song.xmas; // some countries don't label it
      all.set(key, entry);
    });
  }
  return [...all.values()].sort((a, b) => b.points - a.points).map((x) => (x.xmas ? { ...x.song, xmas: true } : x.song));
}

export const GET = respond(3 * 3600, async (q) => {
  const country = (q.get('country') || '').toLowerCase();
  if (country === 'world') {
    const todo = [...WORLD], charts = [], until = Date.now() + 9000;
    await Promise.all([0, 1].map(async () => {
      while (todo.length) charts.push(await patiently(todo.shift(), until).catch(() => []));
    }));
    const got = charts.filter((c) => c.length);
    if (got.length < 6) throw new Problem(502, 'chart_error', 'The worldwide chart isn\'t available right now.');
    return combine(got).slice(0, 200);
  }
  if (!/^[a-z]{2}$/.test(country)) throw new Problem(400, 'bad_request', 'Which country?');
  return patiently(country, Date.now() + 4000);
});
