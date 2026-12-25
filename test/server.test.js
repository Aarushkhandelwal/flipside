import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { server } from '../server.js';

// Stands in for YouTube, so these run offline and without a key.
const realFetch = globalThis.fetch;
const calls = [];
let base;
const video = (id, extra = {}) => ({ id, snippet: { title: `Title ${id}`, channelTitle: 'Artist - Topic', thumbnails: {} }, contentDetails: { duration: 'PT3M20S' }, status: { embeddable: true }, ...extra });

before(async () => {
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    calls.push(url);
    const q = url.searchParams;
    const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
    if (q.get('key') === 'spent') return reply({ error: { message: 'x', errors: [{ reason: 'quotaExceeded' }] } }, 403);
    if (q.get('key') === 'off') return reply({ error: { message: 'API has not been used in project', errors: [{ reason: 'accessNotConfigured' }] } }, 403);
    if (url.pathname.endsWith('/search')) return reply({ items: [{ id: { videoId: 'aaaaaaaaaaa' } }, { id: { videoId: 'bbbbbbbbbbb' } }] });
    if (url.pathname.endsWith('/videos')) return reply({ items: q.get('id').split(',').map((id) => video(id, id[0] === 'b' ? { status: { embeddable: false } } : {})) });
    if (url.pathname.endsWith('/playlists')) return reply({ items: q.get('id') === 'PLmissing000' ? [] : [{ snippet: { title: 'My list' }, contentDetails: { itemCount: 60 } }] });
    if (url.pathname.endsWith('/playlistItems')) {
      const second = q.get('pageToken');
      const items = Array.from({ length: second ? 10 : 50 }, (_, i) => ({ contentDetails: { videoId: `v${String(i + (second ? 50 : 0)).padStart(10, '0')}` } }));
      return reply({ items, ...(!second && { nextPageToken: 'p2' }) });
    }
    return reply({}, 404);
  };
});
after(() => { globalThis.fetch = realFetch; server.close(); });

const get = async (path, key) => {
  const res = await realFetch(base + path, { headers: key ? { 'x-youtube-key': key } : {} });
  return { status: res.status, body: await res.json() };
};

test('search returns only videos that can play here, and remembers the answer', async () => {
  const first = await get('/api/youtube/search?q=song', 'k');
  assert.deepEqual(first.body.map((v) => [v.vid, v.dur]), [['aaaaaaaaaaa', 200]]);
  const used = calls.length;
  await get('/api/youtube/search?q=SONG', 'k');
  assert.equal(calls.length, used, 'a repeat search must not spend quota');
});

test('playlists are read past the first page', async () => {
  const { body } = await get('/api/youtube/playlist?id=PLabcdefghijk', 'k');
  assert.equal(body.name, 'My list');
  assert.equal(body.songs.length, 60);
});

test('problems are explained', async () => {
  assert.equal((await get('/api/youtube/search?q=other')).body.error, 'no_key');
  assert.equal((await get('/api/youtube/search?q=other', 'spent')).body.error, 'quota');
  assert.match((await get('/api/youtube/search?q=other', 'off')).body.message, /isn't turned on/);
  assert.equal((await get('/api/youtube/playlist?id=PLmissing000', 'k')).status, 404);
  assert.equal((await get('/api/spotify/playlist?id=../../x')).status, 400);
  assert.equal((await get('/api/nope')).status, 404);
});
