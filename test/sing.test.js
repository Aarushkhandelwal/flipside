import test from 'node:test';
import assert from 'node:assert/strict';
import { lineAt, lineEnd, fillOf, waitFor, pitchOf, judge, total, praise, pickBacking } from '../public/js/sing.js';

const lines = [{ at: 10, text: 'la la la la la' }, { at: 13, text: 'na na na na' }, { at: 16, text: '' }, { at: 30, text: 'la la la' }];

test('the right line lights up, and fills from start to end', () => {
  assert.equal(lineAt(lines, 5), -1);
  assert.equal(lineAt(lines, 13), 1);
  assert.equal(fillOf(lines, 0, 10), 0);
  assert.equal(fillOf(lines, 0, 13), 1);
  assert.ok(fillOf(lines, 0, 11) < fillOf(lines, 0, 11.5));
  assert.ok(lineEnd(lines, 3) < 33, 'the last line does not stay lit for ever');
});

test('counts down through pauses, but not between ordinary lines', () => {
  assert.equal(waitFor(lines, 7), 3, 'before the first line');
  assert.equal(waitFor(lines, 11), null);
  assert.equal(waitFor(lines, 12.9), null);
  assert.equal(waitFor(lines, 28), 2);
  assert.equal(waitFor(lines, 40), null, 'nothing left to sing');
});

const tone = (hz, rate = 48000, size = 2048, level = 0.2) => Float32Array.from({ length: size }, (_, i) => level * (Math.sin((2 * Math.PI * hz * i) / rate) + 0.5 * Math.sin((4 * Math.PI * hz * i) / rate)));

test('hears the note being sung, and ignores silence and noise', () => {
  for (const hz of [98, 220, 440, 700]) assert.ok(Math.abs(12 * Math.log2(pitchOf(tone(hz), 48000).hz / hz)) < 0.3, `${hz} Hz`);
  assert.ok(Math.abs(pitchOf(tone(220, 44100), 44100).hz - 220) < 4);
  assert.equal(pitchOf(new Float32Array(2048), 48000).hz, 0);
  let seed = 1;
  const noise = Float32Array.from({ length: 2048 }, () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 0.4; });
  assert.equal(pitchOf(noise, 48000).hz, 0);
});

test('singing every line in time scores high, silence scores nothing', () => {
  const take = (hz) => Array.from({ length: 60 }, (_, i) => ({ t: 10 + i * 0.05, hz: hz(i) }));
  const good = judge(take((i) => (i % 5 ? 220 : 0)), 10, 13), silent = judge(take(() => 0), 10, 13);
  const shaky = judge(take((i) => (i % 2 ? 220 : 330)), 10, 13);
  assert.ok(good.score >= 90, String(good.score));
  assert.equal(silent.score, 0);
  assert.ok(shaky.score < good.score);
  assert.equal(judge([], 10, 13), null, 'a line that passed with the microphone off is not judged');
  assert.equal(total([good, silent]).score, Math.round(good.score / 2));
  assert.equal(total([]), null);
  assert.equal(praise(good.score), 'Perfect!');
});

test('finds the version without a singer', () => {
  const videos = ['Blue Sky (Official Video)', 'Blue Sky Karaoke', 'Other Song Karaoke', 'Blue Sky Instrumental'].map((title) => ({ title }));
  assert.deepEqual(pickBacking('Blue Sky', videos).map((v) => v.title), ['Blue Sky Karaoke', 'Blue Sky Instrumental']);
});
