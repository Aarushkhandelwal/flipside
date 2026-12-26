import test from 'node:test';
import assert from 'node:assert/strict';
import { namesFor, pickLyrics, parseTimed, plainTitle } from '../public/js/lyrics.js';
import { parseHints } from '../api/suggest.js';

const entry = (trackName, artistName, duration, extra = {}) => ({ trackName, artistName, duration, plainLyrics: 'la la', ...extra });

test('titles lose the parts that are not the song\'s name', () => {
  assert.equal(plainTitle('Tum Hi Ho (From "Aashiqui 2")'), 'Tum Hi Ho');
  assert.equal(plainTitle('Song Two - Remastered 2011'), 'Song Two');
  assert.equal(plainTitle('Kesariya (Official Video) | Brahmastra'), 'Kesariya');
  assert.equal(plainTitle('(I Can\'t Get No) Satisfaction'), '(I Can\'t Get No) Satisfaction');
});

test('lyrics match by name and artist, never by name alone', () => {
  const song = { src: 'match', title: 'Tum Hi Ho', artist: 'Mithoon & Arijit Singh', dur: 262 };
  const right = entry('Tum Hi Ho (From "Aashiqui 2")', 'Arijit Singh', 262, { syncedLyrics: '[00:01.00] la' });
  assert.equal(pickLyrics(namesFor(song), [entry('Tum Hi Ho', 'Someone Else', 199), entry('Tum Hi Ho', 'Arijit Singh', 240), right], 262), right);
  assert.equal(pickLyrics(namesFor(song), [entry('Tum Hi Ho', 'Someone Else', 199)], 262), null);
  assert.equal(pickLyrics(namesFor(song), [entry('Tum Hi Aana', 'Arijit Singh', 262)], 262), null);
});

test('video titles work either way round', () => {
  for (const title of ['BELLAKEO (Video Oficial) - Peso Pluma, Anitta', 'Peso Pluma, Anitta - BELLAKEO (Official Video)']) {
    assert.ok(pickLyrics(namesFor({ src: 'youtube', title, artist: 'Some Channel' }), [entry('Bellakeo', 'Peso Pluma', 197)]), title);
  }
});

test('timed lyrics are read in order, with repeated lines', () => {
  assert.deepEqual(parseTimed('[ar:Nobody]\n[00:10.50] two\n[00:01.00][01:00.00] one'),
    [{ at: 1, text: 'one' }, { at: 10.5, text: 'two' }, { at: 60, text: 'one' }]);
});

test('search hints are read from Apple\'s list', () => {
  const xml = '<dict><key>title</key><string>Suggestions</string><key>term</key><string>drum &amp; bass</string><key>url</key><string>x</string><key>term</key><string>drums</string></dict>';
  assert.deepEqual(parseHints(xml), ['drum & bass', 'drums']);
});
