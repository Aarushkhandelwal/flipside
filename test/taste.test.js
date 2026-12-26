import test from 'node:test';
import assert from 'node:assert/strict';
import { measure, scaled, RATE } from '../public/js/sound.js';
import { weigh, profile, arrange, closeness, soundFit, average, traits } from '../public/js/taste.js';
import { Queue } from '../public/js/queue.js';

const make = (bpm, { bass = 0, chord = [261.6, 329.6, 392] } = {}) => Float32Array.from({ length: RATE * 12 }, (_, i) => {
  const t = i / RATE, hit = Math.exp(-((t * bpm / 60) % 1) * 18), noise = ((i * 7919) % 1000) / 500 - 1;
  return 0.3 * (hit * noise * 0.6 + chord.reduce((s, f) => s + Math.sin(2 * Math.PI * f * t), 0) / 9 + bass * Math.sin(2 * Math.PI * 60 * t));
});

test('the beat, bass and tone of a song are measured', () => {
  for (const bpm of [80, 100, 128]) assert.ok(Math.abs(measure(make(bpm)).bpm - bpm) < 2, `${bpm}`);
  assert.ok(scaled(measure(make(100, { bass: 1 }))).bass > scaled(measure(make(100))).bass + 0.5);
  assert.ok(measure(make(100)).tone > measure(make(100, { chord: [261.6, 311.1, 392] })).tone);
  assert.equal(measure(new Float32Array(RATE * 12)), null);
  assert.equal(measure(new Float32Array(100)), null);
});

const loud = { bpm: 140, beat: 0.8, bass: 0.9, bright: 0.6, tone: 0.3, energy: 0.9 };
const soft = { bpm: 75, beat: 0.2, bass: 0.1, bright: 0.2, tone: 0.6, energy: 0.2 };

test('finishing counts for a song, skipping early counts against it', () => {
  assert.equal(weigh({ heard: 200, dur: 200, how: 'done' }), 1);
  assert.equal(weigh({ heard: 5, dur: 200, how: 'skip' }), -1);
  assert.ok(weigh({ heard: 30, dur: 30, how: 'done', preview: true }) < 1);
  assert.equal(weigh({ heard: 10, dur: 200, how: 'left' }), 0);
});

test('songs that sound like finished ones win, and skipped sounds sink', () => {
  const now = Date.now();
  const events = [...Array(4)].map((_, i) => ({ key: `l${i}`, artist: `A${i}`, genre: 'x', w: 1, at: now })).concat([...Array(4)].map((_, i) => ({ key: `s${i}`, artist: `B${i}`, genre: 'x', w: -1, at: now })));
  const sounds = Object.fromEntries(events.map((e) => [e.key, e.w > 0 ? loud : soft]));
  const taste = profile(events, sounds, now);
  assert.ok(soundFit(loud, taste).fit > 0.5 && soundFit(soft, taste).fit < -0.5);
  const list = arrange([{ song: { artist: 'New1' }, f: soft }, { song: { artist: 'New2' }, f: loud }], taste);
  assert.equal(list[0].song.artist, 'New2');
  assert.deepEqual(average(taste), loud);
});

test('two different tastes can live side by side', () => {
  const now = Date.now();
  const events = ['a', 'b', 'c', 'd'].map((key) => ({ key, artist: key, w: 1, at: now }));
  const taste = profile(events, { a: loud, b: loud, c: soft, d: soft }, now);
  const middle = { bpm: 105, beat: 0.5, bass: 0.5, bright: 0.4, tone: 0.45, energy: 0.55 };
  assert.ok(soundFit(loud, taste).fit > soundFit(middle, taste).fit);
  assert.ok(soundFit(soft, taste).fit > soundFit(middle, taste).fit);
});

test('one artist can\'t fill the list, and shown-but-ignored songs fade', () => {
  const taste = profile([], {});
  const same = [...Array(5)].map((_, i) => ({ song: { id: i, artist: 'One' }, f: loud, near: 1 }));
  const list = arrange([...same, { song: { artist: 'Two' }, f: loud, near: 0.6 }], taste, { limit: 3 });
  assert.ok(list.slice(0, 2).some((c) => c.song.artist === 'Two'));
  assert.equal(arrange([{ song: { artist: 'P' }, f: loud, seen: 4 }, { song: { artist: 'Q' }, f: loud }], taste)[0].song.artist, 'Q');
});

test('a double-time beat still counts as related, and songs get plain descriptions', () => {
  assert.ok(closeness({ ...loud, bpm: 70 }, loud) > closeness({ ...loud, bpm: 100 }, loud));
  assert.equal(closeness(loud, loud), 1);
  assert.deepEqual(traits(loud), ['heavy bass', 'high energy']);
});

test('only waiting suggestions are rearranged', () => {
  const q = new Queue();
  q.start([{ id: 'now' }, { id: 'mine' }, { id: 'a', auto: true }, { id: 'b', auto: true }], 0);
  assert.equal(q.resuggest((songs) => [...songs].reverse()), true);
  assert.deepEqual(q.items.map((i) => i.song.id), ['now', 'mine', 'b', 'a']);
  q.setShuffle(true); q.setShuffle(false);
  assert.deepEqual(q.items.map((i) => i.song.id), ['now', 'mine', 'b', 'a']);
});
