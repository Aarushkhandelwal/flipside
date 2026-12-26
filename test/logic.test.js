import test from 'node:test';
import assert from 'node:assert/strict';
import { Queue } from '../public/js/queue.js';
import { parseLink, parseSongList, fromFileName, songKey, readId3 } from '../public/js/parse.js';
import { rank } from '../public/js/match.js';
import { parsePlaylist, parseTrack } from '../lib/spotify.js';

const songs = (n) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, title: `Song ${i}` }));
const ids = (q) => q.items.map((i) => i.song.id);

test('shuffle keeps every song, keeps the current one, and undoes cleanly', () => {
  const q = new Queue();
  q.start(songs(30), 4);
  q.setShuffle(true);
  assert.equal(q.current.id, 's4');
  assert.deepEqual([...ids(q)].sort(), songs(30).map((s) => s.id).sort());
  assert.notDeepEqual(ids(q), songs(30).map((s) => s.id));
  q.setShuffle(false);
  assert.deepEqual(ids(q), songs(30).map((s) => s.id));
  assert.equal(q.current.id, 's4');
});

test('starting a list with shuffle on plays the chosen song first, then all the others', () => {
  const q = new Queue({ shuffle: true });
  q.start(songs(10), 7);
  assert.equal(q.current.id, 's7');
  assert.equal(q.upcoming.length, 9);
});

test('play next goes straight after the current song and survives un-shuffling', () => {
  const q = new Queue();
  q.start(songs(4), 1);
  q.playNext([{ id: 'x' }, { id: 'y' }]);
  assert.deepEqual(ids(q), ['s0', 's1', 'x', 'y', 's2', 's3']);
  q.setShuffle(true);
  q.setShuffle(false);
  assert.deepEqual(ids(q), ['s0', 's1', 'x', 'y', 's2', 's3']);
});

test('songs added to the queue play next in the order they were added, not after the whole playlist', () => {
  const q = new Queue();
  q.start(songs(50), 0);
  q.add([{ id: 'x' }]); q.add([{ id: 'y' }]);
  q.append([{ id: 'suggested', auto: true }]);
  q.add([{ id: 'z' }]);
  assert.deepEqual(ids(q).slice(0, 5), ['s0', 'x', 'y', 'z', 's1']);
  assert.equal(ids(q).at(-1), 'suggested');
  assert.equal(q.next().id, 'x');
  assert.deepEqual(q.mine.map((i) => i.song.id), ['y', 'z']);
});

test('playing something else, shuffling or saving keeps the queued songs next', () => {
  let q = new Queue();
  q.start(songs(20), 0);
  q.add([{ id: 'x' }, { id: 'y' }]);
  q.start(songs(9), 4);
  assert.deepEqual(ids(q).slice(4, 8), ['s4', 'x', 'y', 's5']);
  q.setShuffle(true);
  assert.deepEqual(q.upcoming.slice(0, 2).map((i) => i.song.id), ['x', 'y']);
  q = new Queue(JSON.parse(JSON.stringify(q)));
  q.setShuffle(false);
  assert.deepEqual(ids(q), ['s0', 's1', 's2', 's3', 's4', 'x', 'y', 's5', 's6', 's7', 's8']);
  q.start([{ id: 'x' }]);
  assert.deepEqual(ids(q), ['x', 'y'], 'playing a queued song does not leave it queued as well');
});

test('jumping ahead keeps queued songs, and placing songs by hand puts them exactly there', () => {
  const q = new Queue();
  q.start(songs(6), 0);
  q.add([{ id: 'x' }, { id: 'y' }]);
  q.jump(q.items.find((i) => i.song.id === 's3').qid);
  assert.deepEqual(ids(q), ['s0', 's1', 's2', 's3', 'x', 'y', 's4', 's5']);
  q.place([{ id: 'mid', auto: true }], 3);
  assert.deepEqual(q.upcoming.map((i) => i.song.id), ['x', 'y', 's4', 'mid', 's5']);
  assert.equal(q.mine.length, 2);
  q.move(q.items.find((i) => i.song.id === 's5').qid, 1);
  assert.deepEqual(q.mine.map((i) => i.song.id), ['x', 's5', 'y']);
  q.move(q.items.find((i) => i.song.id === 'x').qid, 4);
  assert.deepEqual(q.upcoming.map((i) => [i.song.id, Boolean(i.mine)]), [['s5', true], ['y', true], ['s4', false], ['mid', false], ['x', false]]);
});

test('repeat modes, moving and removing', () => {
  const q = new Queue();
  q.start(songs(3), 2);
  assert.equal(q.next(true), null);
  q.repeat = 'all';
  assert.equal(q.next(true).id, 's0');
  q.repeat = 'one';
  assert.equal(q.next(true).id, 's0');
  assert.equal(q.next(false).id, 's1', 'the skip button still moves on');
  q.start(songs(5), 1);
  q.move(q.items[4].qid, 0);
  assert.deepEqual(ids(q), ['s0', 's1', 's4', 's2', 's3']);
  q.remove(q.items[0].qid);
  assert.equal(q.current.id, 's1');
  q.clearUpcoming();
  assert.deepEqual(ids(q), ['s1']);
});

test('adding to an empty queue makes the first song current', () => {
  const q = new Queue();
  q.add(songs(2));
  assert.equal(q.current.id, 's0');
});

test('links', () => {
  const p = '37i9dQZF1DXcBWIGoYBM5M';
  assert.deepEqual(parseLink(`https://open.spotify.com/playlist/${p}?si=abc`), { service: 'spotify', kind: 'playlist', id: p });
  assert.equal(parseLink(`https://open.spotify.com/intl-de/track/${p}`).kind, 'track');
  assert.equal(parseLink(`spotify:playlist:${p}`).id, p);
  assert.equal(parseLink('https://youtu.be/dQw4w9WgXcQ?t=4').id, 'dQw4w9WgXcQ');
  assert.equal(parseLink('youtube.com/shorts/dQw4w9WgXcQ').kind, 'video');
  assert.equal(parseLink('https://music.youtube.com/playlist?list=PLabcdefghijk').id, 'PLabcdefghijk');
  assert.deepEqual(parseLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLabcdefghijk'),
    { service: 'youtube', kind: 'video', id: 'dQw4w9WgXcQ', list: 'PLabcdefghijk' });
  assert.equal(parseLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ').list, null);
  for (const bad of ['tum hi ho', 'https://example.com/playlist/x', 'https://open.spotify.com.evil.com/playlist/' + p, '']) assert.equal(parseLink(bad), null);
});

test('CSV and plain text lists', () => {
  const csv = '\uFEFF"Track URI","Track Name","Artist Name(s)","Track Duration (ms)"\r\n' +
    '"spotify:track:3h5T5JypYU7huFiVYhv1dr","Hello, ""World""","A;B","200400"\r\n,"No id","C",""\r\n';
  const [a, b] = parseSongList(csv);
  assert.deepEqual([a.id, a.title, a.artist, a.dur], ['sp:3h5T5JypYU7huFiVYhv1dr', 'Hello, "World"', 'A, B', 200]);
  assert.equal(b.id, 'tx:no id|c');
  const plain = parseSongList('1. Arijit Singh - Tum Hi Ho\n\nQueen – Bohemian Rhapsody\nJust a title, really');
  assert.deepEqual(plain.map((s) => [s.artist, s.title]), [['Arijit Singh', 'Tum Hi Ho'], ['Queen', 'Bohemian Rhapsody'], ['', 'Just a title, really']]);
});

test('names and identities', () => {
  assert.deepEqual(fromFileName('03 - Daft_Punk - One More Time.mp3'), { artist: 'Daft Punk', title: 'One More Time' });
  assert.deepEqual(fromFileName('voice.m4a'), { artist: '', title: 'voice' });
  assert.equal(songKey({ title: 'Tum Hi Ho (From "Aashiqui 2")', artist: 'Arijit Singh, Mithoon' }), songKey({ title: 'Tum hi ho', artist: 'Arijit Singh' }));
  assert.notEqual(songKey({ title: 'तुम ही हो', artist: 'x' }), songKey({ title: 'केसरिया', artist: 'x' }));
});

test('ID3 tags', () => {
  const frame = (id, body) => [...Buffer.from(id), 0, 0, 0, body.length, 0, 0, ...body];
  const frames = [...frame('TIT2', [3, ...Buffer.from('Kesariya')]), ...frame('TPE1', [0, ...Buffer.from('Arijit')]),
    ...frame('APIC', [0, ...Buffer.from('image/png'), 0, 3, 0, 1, 2, 3])];
  const tags = readId3(new Uint8Array([...Buffer.from('ID3'), 3, 0, 0, 0, 0, frames.length >> 7, frames.length & 127, ...frames, ...Array(20).fill(0)]).buffer);
  assert.equal(tags.title, 'Kesariya');
  assert.equal(tags.artist, 'Arijit');
  assert.equal(tags.picture.size, 3);
  assert.deepEqual(readId3(new Uint8Array(50).buffer), {});
});

test('matching prefers the original, unless a remix was asked for', () => {
  const videos = [
    { vid: 'live', title: 'Artist - Song (Live)', channel: 'Fan', dur: 300 },
    { vid: 'remix', title: 'Artist - Song (Remix)', channel: 'DJ', dur: 200 },
    { vid: 'real', title: 'Song', channel: 'Artist - Topic', dur: 201 },
  ];
  assert.equal(rank({ title: 'Song', artist: 'Artist', dur: 200 }, videos)[0].vid, 'real');
  assert.equal(rank({ title: 'Song (Remix)', artist: 'Artist', dur: 200 }, videos)[0].vid, 'remix');
});

test('Spotify page reading', () => {
  const id = '37i9dQZF1DXcBWIGoYBM5M';
  const item = (uri, name) => ({ itemV3: { data: { uri, identityTrait: { name, contributors: { items: [{ name: 'A' }, { name: 'B' }] } },
    consumptionExperienceTrait: { duration: { seconds: 99 } }, visualIdentityTrait: { url: 'https://image-cdn-ak.spotifycdn.com/image/abc' } } } });
  const state = { entities: { items: { [`spotify:playlist:${id}`]: { name: 'Mix', content: { totalCount: 40, items: [
    item('spotify:track:3h5T5JypYU7huFiVYhv1dr', 'One'), item('spotify:episode:3h5T5JypYU7huFiVYhv1dr', 'Podcast'), { itemV3: {} }] } } } } };
  const html = `<script id="initialState" type="text/plain">${Buffer.from(JSON.stringify(state)).toString('base64')}</script>`;
  const list = parsePlaylist(html, id);
  assert.deepEqual([list.name, list.total, list.songs.length], ['Mix', 40, 1]);
  assert.deepEqual(list.songs[0], { id: '3h5T5JypYU7huFiVYhv1dr', title: 'One', artist: 'A, B', dur: 99, art: 'https://image-cdn-ak.spotifycdn.com/image/abc' });
  assert.equal(parsePlaylist('<html></html>', id), null);
  assert.equal(parseTrack('<meta property="og:type" content="music.song"/><meta property="og:title" content="Rock &amp; Roll &#x27;n"/>', 'x').title, "Rock & Roll 'n");
});
