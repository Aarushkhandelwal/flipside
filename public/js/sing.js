// The rules of karaoke: which words are due, what note a voice is on, and how a line was sung.
// Nothing here touches the page, so it can be tested.

/** The line being sung at `t`, or -1 before the first. */
export const lineAt = (lines, t) => lines.findLastIndex((l) => l.at <= t);

/** When a line is probably finished. The words come with start times only, so long pauses are guessed from the line's length. */
export function lineEnd(lines, i, dur = Infinity) {
  const { at, text } = lines[i];
  const next = lines[i + 1]?.at ?? dur;
  return Math.max(at + 0.3, Math.min(next, at + 1.2 + text.length * 0.11));
}

/** How much of a line has been sung, from 0 to 1. */
export function fillOf(lines, i, t, dur) {
  const { at } = lines[i];
  return Math.max(0, Math.min(1, (t - at) / ((lineEnd(lines, i, dur) - at) * 0.94)));
}

/** During a pause of 4 seconds or more: seconds until the next words. Otherwise null. */
export function waitFor(lines, t, dur) {
  const i = lineAt(lines, t);
  if (i >= 0 && lines[i].text && t < lineEnd(lines, i, dur)) return null;
  const next = lines.find((l, n) => n > i && l.text);
  if (!next) return null;
  let last = i;
  while (last >= 0 && !lines[last].text) last--;
  const from = last < 0 ? 0 : lineEnd(lines, last, dur);
  return next.at - from >= 4 ? next.at - t : null;
}

/** The note in a short piece of sound: { hz, clear, loud }. `hz` is 0 when there's no clear note. (McLeod's method) */
export function pitchOf(sound, rate) {
  let power = 0;
  for (const x of sound) power += x * x;
  const loud = Math.sqrt(power / sound.length);
  if (loud < 0.004) return { hz: 0, clear: 0, loud };
  const low = Math.floor(rate / 1000), high = Math.min(Math.floor(rate / 70), sound.length >> 1);
  const like = new Float32Array(high + 1);
  const span = sound.length - high;
  for (let lag = low; lag <= high; lag++) {
    let same = 0, size = 0;
    for (let i = 0; i < span; i++) { const a = sound[i], b = sound[i + lag]; same += a * b; size += a * a + b * b; }
    like[lag] = size ? (2 * same) / size : 0;
  }
  const peaks = [];
  for (let lag = low + 1; lag < high; lag++) if (like[lag] > 0.3 && like[lag] >= like[lag - 1] && like[lag] > like[lag + 1]) peaks.push(lag);
  if (!peaks.length) return { hz: 0, clear: 0, loud };
  const best = Math.max(...peaks.map((p) => like[p]));
  const lag = peaks.find((p) => like[p] >= best * 0.9);
  const [a, b, c] = [like[lag - 1], like[lag], like[lag + 1]];
  const exact = lag + (a - c) / (2 * (a - 2 * b + c) || 1);
  return { hz: best > 0.6 ? rate / exact : 0, clear: best, loud };
}

/**
 * How one line was sung. `frames` are { t, hz } samples; hz is 0 when no voice was heard.
 * It measures singing at the right moments and holding steady notes. It can't know the song's real tune.
 */
export function judge(frames, from, to) {
  const mine = frames.filter((f) => f.t >= from && f.t <= to);
  if (mine.length < 4) return null;
  const voiced = mine.filter((f) => f.hz);
  const timing = Math.min(1, voiced.length / mine.length / 0.65); // everyone has to breathe
  let steps = 0, smooth = 0;
  for (let i = 1; i < mine.length; i++) {
    if (!mine[i].hz || !mine[i - 1].hz) continue;
    steps++;
    if (Math.abs(12 * Math.log2(mine[i].hz / mine[i - 1].hz)) < 0.9) smooth++;
  }
  const steady = steps ? smooth / steps : 0;
  return { timing, steady, score: Math.round(100 * timing * (0.7 + 0.3 * steady)), weight: to - from };
}

export const praise = (score) => (score >= 85 ? 'Perfect!' : score >= 65 ? 'Great!' : score >= 40 ? 'Good' : score >= 15 ? 'Keep going' : '');

/** The whole song, with longer lines counting for more. Null if nothing was judged. */
export function total(lines) {
  const weight = lines.reduce((n, l) => n + l.weight, 0);
  if (!weight) return null;
  const mean = (key) => lines.reduce((n, l) => n + l[key] * l.weight, 0) / weight;
  return { score: Math.round(mean('score')), timing: Math.round(100 * mean('timing')), steady: Math.round(100 * mean('steady')), lines: lines.length, best: lines.filter((l) => l.score >= 65).length };
}

const BACKING = /karaoke|instrumental|backing track|minus one|without vocals?|no vocals?/i;
/** Search results that look like this song without the singer, best first. */
export function pickBacking(title, videos) {
  const words = title.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length > 1);
  const rate = (v) => {
    const name = v.title.toLowerCase();
    return words.filter((w) => name.includes(w)).length / (words.length || 1) + (/karaoke/i.test(name) ? 0.2 : 0);
  };
  return videos.filter((v) => BACKING.test(v.title) && rate(v) >= 0.5).sort((a, b) => rate(b) - rate(a));
}
