import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import * as youtube from '../public/js/youtube.js';
import { GET as spotify } from '../api/spotify.js';
import { GET as related } from '../api/related.js';

// Stands in for the real services, so these run offline and without a key.
const realFetch = globalThis.fetch;
const calls = [];
const video = (id, extra = {}) => ({ id, snippet: { title: `Title ${id}`, channelTitle: 'Artist - Topic', thumbnails: {} }, contentDetails: { duration: 'PT3M20S' }, status: { embeddable: true }, ...extra });

before(() => {
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    calls.push(url);
    const q = url.searchParams;
    const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.hostname === 'api.deezer.com') {
      if (url.pathname === '/search/artist') return reply({ data: [{ id: 1, name: 'Justice', nb_fan: 5 }, { id: 2, name: 'Justice', nb_fan: 900 }, { id: 3, name: 'Justice League', nb_fan: 9999 }] });
      return reply({ data: url.pathname === '/artist/2/related' ? [{ name: 'SebastiAn' }] : [] });
    }
    if (url.hostname === 'open.spotify.com') return reply({}, url.pathname.includes('404') ? 404 : 200);
    if (q.get('key') === 'spent') return reply({ error: { message: 'x', errors: [{ reason: 'quotaExceeded' }] } }, 403);
    if (q.get('key') === 'off') return reply({ error: { message: 'API has not been used in project', errors: [{ reason: 'accessNotConfigured' }] } }, 403);
    if (url.pathname.endsWith('/search')) return reply({ items: [{ id: { videoId: 'aaaaaaaaaaa' } }, { id: { videoId: 'bbbbbbbbbbb' } }] });
    if (url.pathname.endsWith('/videos')) return reply({ items: q.get('id').split(',').map((id) => video(id, id[0] === 'b' ? { status: { embeddable: false } } : {})) });
    if (url.pathname.endsWith('/playlists')) return reply({ items: q.get('id') === 'missing' ? [] : [{ snippet: { title: 'My list' }, contentDetails: { itemCount: 60 } }] });
    const second = q.get('pageToken');
    const items = Array.from({ length: second ? 10 : 50 }, (_, i) => ({ contentDetails: { videoId: `v${String(i + (second ? 50 : 0)).padStart(10, '0')}` } }));
    return reply({ items, ...(!second && { nextPageToken: 'p2' }) });
  };
});
after(() => { globalThis.fetch = realFetch; });

test('YouTube search returns only videos that can play here, and never asks twice', async () => {
  const found = await youtube.search('song', 'k');
  assert.deepEqual(found.map((v) => [v.vid, v.dur]), [['aaaaaaaaaaa', 200]]);
  const used = calls.length;
  await youtube.search(' SONG ', 'k');
  assert.equal(calls.length, used);
});

test('YouTube playlists are read past the first page, in order', async () => {
  const list = await youtube.playlist('PL1', 'k');
  assert.equal(list.songs.length, 60);
  assert.deepEqual([list.name, list.songs[0].vid, list.songs[59].vid], ['My list', 'v0000000000', 'v0000000059']);
});

test('YouTube problems are explained', async () => {
  await assert.rejects(youtube.search('other', ''), { code: 'no_key' });
  await assert.rejects(youtube.search('other', 'spent'), { code: 'quota' });
  await assert.rejects(youtube.search('other', 'off'), /isn't turned on/);
  await assert.rejects(youtube.playlist('missing', 'k'), { code: 'not_found' });
});

const ask = async (fn, query) => { const r = await fn(new Request(`https://x.test/api/y?${query}`)); return { status: r.status, body: await r.json(), cache: r.headers.get('cache-control') }; };

test('the Spotify helper only accepts Spotify ids and reports missing playlists', async () => {
  const before = calls.length;
  assert.equal((await ask(spotify, 'kind=playlist&id=../../x')).status, 400);
  assert.equal((await ask(spotify, 'kind=album&id=37i9dQZF1DXcBWIGoYBM5M')).status, 400);
  assert.equal(calls.length, before, 'bad requests never leave the site');
  const missing = await ask(spotify, 'kind=playlist&id=404i9dQZF1DXcBWIGoYBM5');
  assert.deepEqual([missing.status, missing.cache], [404, 'no-store']);
  assert.equal((await ask(spotify, 'kind=playlist&id=37i9dQZF1DXcBWIGoYBM5M')).body.error, 'spotify_changed');
});

test('similar artists come from the best-known artist with that exact name', async () => {
  assert.deepEqual((await ask(related, 'artist=justice')).body, ['SebastiAn']);
});
