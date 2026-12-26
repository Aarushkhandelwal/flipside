import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { movesOf, trendingOf, genresOf, groupArtists } from '../public/js/charts.js';
import { GET, combine, WORLD } from '../api/chart.js';

const now = new Date('2026-12-26').getTime();
const daysAgo = (n) => new Date(now - n * 86400e3).toISOString().slice(0, 10);
const songs = Array.from({ length: 60 }, (_, i) => ({ id: `s${i}`, title: `Song ${i}`, artist: `A${i}` }));

test('movement says how many places a song climbed, or that it is new', () => {
  assert.deepEqual(movesOf(['b', 'a', 'c'], ['a', 'b', 'x']), { b: 1, a: -1, c: 'new' });
  assert.deepEqual(movesOf(['a'], null), {});
});

test('trending holds recent releases only, newest and climbing ones first, without Christmas songs', () => {
  const facts = Object.fromEntries(songs.map((s, i) => [s.id, { out: daysAgo(i % 2 ? 10 : 900) }]));
  facts.s1.xmas = true;
  const list = trendingOf(songs, facts, { s9: 12 }, { now });
  assert.ok(list.length === 29 && list.every((s) => Number(s.id.slice(1)) % 2) && !list.some((s) => s.id === 's1'));
  assert.ok(list.indexOf(songs[9]) < list.indexOf(songs[7]));
});

test('genre lists need enough songs, and a song can be in two', () => {
  const facts = Object.fromEntries(songs.map((s, i) => [s.id, { genres: i < 12 ? ['Pop', 'Tamil'] : i < 40 ? ['Pop'] : ['Rock'].slice(i > 45) }]));
  assert.deepEqual(genresOf(songs, facts).map(([g, l]) => [g, l.length]), [['Pop', 40], ['Tamil', 12]]);
});

test('artists who belong together share a mix, and nobody leads two', () => {
  const groups = groupArtists(['Karan', 'AP', 'Arijit', 'Shubh'], new Map([['Karan', ['ap', 'Shubh', 'New One']], ['Arijit', ['Atif']]]));
  assert.deepEqual(groups.map((g) => [g.lead, g.mine, g.near]), [['Karan', ['AP', 'Shubh'], ['New One']], ['Arijit', [], ['Atif']]]);
});

test('the worldwide chart favours songs that are high in many countries, and joins versions of one song', () => {
  const s = (title, artist = 'X') => ({ id: title, title, artist });
  assert.deepEqual(combine([[s('Local'), s('Big')], [s('Other'), s('Big (Remix)')], [s('Third'), s('Big')]]).map((x) => x.title).slice(0, 1), ['Big']);
});

// Apple turns away bursts of requests; the helper has to cope.
const realFetch = globalThis.fetch;
let refuse = () => false;
const asked = [];
before(() => {
  globalThis.fetch = async (url) => {
    const country = String(url).match(/v2\/(\w\w)\//)[1];
    asked.push(country);
    if (refuse(country)) return new Response('<html>503', { status: 503 });
    return Response.json({ feed: { results: [{ id: country, name: `Hit ${country}`, artistName: 'A', releaseDate: '2026-12-01', genres: [{ genreId: '34', name: 'Music' }, { genreId: '14', name: 'Pop' }] }, { id: 'x', name: 'Jingle Bells', artistName: 'B', genres: [] }] } });
  };
});
after(() => { globalThis.fetch = realFetch; });
const chart = async (country) => { const r = await GET(new Request(`https://x.test/api/chart?country=${country}`)); return { status: r.status, body: await r.json() }; };

test('a refused country is asked again, and answers are remembered', async () => {
  const tries = {};
  refuse = (c) => { tries[c] = (tries[c] || 0) + 1; return tries[c] === 1; };
  const { status, body } = await chart('world');
  assert.equal(status, 200);
  assert.equal(body.length, WORLD.length + 1);
  assert.deepEqual([body[0].title, body[0].xmas], ['Jingle Bells', true]);
  const before = asked.length;
  const india = await chart('in');
  assert.deepEqual([india.body[0].genres, asked.length], [['Pop'], before]);
});

test('bad countries are refused', async () => { assert.equal((await chart('../x')).status, 400); });
