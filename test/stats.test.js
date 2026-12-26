import test from 'node:test';
import assert from 'node:assert/strict';
import { note, tally, favoured, mergeDiary, emptyDiary, isPlay } from '../public/js/stats.js';
import { profile, soundFit } from '../public/js/taste.js';

const DAY = 86400e3, now = new Date(2026, 11, 26, 15).getTime();
const song = (title, artist = title) => ({ id: title, src: 'match', title, artist, dur: 200 });
const play = (diary, s, daysAgo, times = 1) => { for (let i = 0; i < times; i++) note(diary, { song: s, heard: 200, dur: 200, how: 'done' }, now - daysAgo * DAY); };

test('a skip is not a play, but a finished preview is', () => {
  assert.equal(isPlay({ heard: 8, dur: 200, how: 'skip' }), false);
  assert.equal(isPlay({ heard: 45, dur: 200, how: 'skip' }), true);
  assert.equal(isPlay({ heard: 28, dur: 30, how: 'done' }), true);
  assert.equal(isPlay({ heard: 2, dur: 200, how: 'done' }), false);
});

test('week, month and year each have their own top song', () => {
  const d = emptyDiary();
  play(d, song('Old'), 200, 9); play(d, song('Lately'), 15, 6); play(d, song('Now', 'Me & You'), 2, 3); play(d, song('Edge'), 7, 1);
  assert.deepEqual(tally(d, 7, now).songs.map((r) => [r.song.title, r.plays]), [['Now', 3]]);
  assert.equal(tally(d, 30, now).songs[0].song.title, 'Lately');
  assert.equal(tally(d, 365, now).songs[0].song.title, 'Old');
  assert.equal(tally(d, 7, now).seconds, 600);
  assert.deepEqual(tally(d, 7, now).artists.map((a) => a.name), ['Me', 'You']);
});

test('plays from this week steer more than the month, and the month more than the year', () => {
  const d = emptyDiary();
  play(d, song('Year'), 100); play(d, song('Month'), 20); play(d, song('Week'), 1);
  const points = Object.fromEntries(favoured(d, 0, now).map((x) => [x.song.title, x.points]));
  assert.ok(points.Week > points.Month && points.Month > points.Year && points.Year > 0);
  assert.equal(favoured(d, now - 5 * DAY, now).length, 1);

  const loud = { bpm: 140, beat: 0.8, bass: 0.9, bright: 0.6, tone: 0.3, energy: 0.9 }, soft = { bpm: 75, beat: 0.2, bass: 0.1, bright: 0.2, tone: 0.6, energy: 0.2 };
  const taste = profile([{ key: 'l', artist: 'Loud', w: 1, at: now - 2 * DAY }, { key: 's', artist: 'Soft', w: 1, at: now - 60 * DAY }], { l: loud, s: soft }, now);
  assert.ok(soundFit(loud, taste).fit > soundFit(soft, taste).fit);
  assert.ok(taste.artists.get('loud') > taste.artists.get('soft'));
});

test('anything over a year old is dropped', () => {
  const d = emptyDiary();
  play(d, song('Ancient'), 400); play(d, song('New'), 0);
  assert.deepEqual(Object.keys(d.songs).length, 1);
  assert.equal(tally(d, 9999, now).plays, 1);
});

test('loading the same backup twice counts once, and junk is ignored', () => {
  const a = emptyDiary(), b = emptyDiary();
  play(b, song('X'), 1, 4);
  mergeDiary(a, JSON.parse(JSON.stringify(b))); mergeDiary(a, b); mergeDiary(a, { songs: {}, days: { x: { k: [1] }, 1: null } }); mergeDiary(a, null);
  assert.equal(tally(a, 7, now).plays, 4);
});
