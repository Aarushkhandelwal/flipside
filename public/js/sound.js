// Listens to a song and measures how it sounds: beat, bass, tone, brightness and energy.
// Pure maths on audio samples, so it can be tested and run away from the page (see sound-worker.js).

export const RATE = 22050;
const SIZE = 2048, HOP = 512, FPS = RATE / HOP;

const reversed = new Uint16Array(SIZE);
const cos = new Float32Array(SIZE / 2), sin = new Float32Array(SIZE / 2), hann = new Float32Array(SIZE);
for (let i = 0, bits = Math.log2(SIZE); i < SIZE; i++) {
  let r = 0;
  for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
  reversed[i] = r;
  hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE);
  if (i < SIZE / 2) { cos[i] = Math.cos((2 * Math.PI * i) / SIZE); sin[i] = -Math.sin((2 * Math.PI * i) / SIZE); }
}

function fft(re, im) {
  for (let i = 0; i < SIZE; i++) {
    const j = reversed[i];
    if (j > i) { const t = re[i]; re[i] = re[j]; re[j] = t; }
  }
  im.fill(0);
  for (let half = 1; half < SIZE; half *= 2) {
    const step = SIZE / (half * 2);
    for (let start = 0; start < SIZE; start += half * 2) {
      for (let k = 0; k < half; k++) {
        const c = cos[k * step], s = sin[k * step], a = start + k, b = a + half;
        const tr = re[b] * c - im[b] * s, ti = re[b] * s + im[b] * c;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
      }
    }
  }
}

// How strongly each note belongs to a major or minor key (Krumhansl and Kessler's listening tests).
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
function matches(notes, profile, shift) {
  const mean = (a) => a.reduce((x, y) => x + y, 0) / 12;
  const mn = mean(notes), mp = mean(profile);
  let top = 0, a = 0, b = 0;
  for (let i = 0; i < 12; i++) {
    const x = notes[(i + shift) % 12] - mn, y = profile[i] - mp;
    top += x * y; a += x * x; b += y * y;
  }
  return a && b ? top / Math.sqrt(a * b) : 0;
}

/** Beats per minute and how clear the beat is, from how suddenly the sound grows moment to moment. */
function tempo(onsets) {
  const n = onsets.length;
  const smooth = onsets.map((v, i) => {
    let sum = 0, c = 0;
    for (let j = Math.max(0, i - 8); j <= Math.min(n - 1, i + 8); j++) { sum += onsets[j]; c++; }
    return Math.max(0, v - sum / c);
  });
  const at = (lag) => {
    let sum = 0;
    for (let i = lag; i < n; i++) sum += smooth[i] * smooth[i - lag];
    return sum / (n - lag);
  };
  const zero = at(0) || 1;
  const longest = Math.min(n - 2, Math.ceil((FPS * 60) / 60) * 2 + 2);
  const power = Float32Array.from({ length: longest + 1 }, (_, lag) => (lag < 8 ? 0 : at(lag) / zero));
  let best = 0, bestScore = -1;
  for (let lag = Math.floor((FPS * 60) / 185); lag <= Math.ceil((FPS * 60) / 62) && lag < longest; lag++) {
    const bpm = (FPS * 60) / lag;
    const echo = Math.max(power[lag * 2 - 1] || 0, power[lag * 2] || 0, power[lag * 2 + 1] || 0);
    const score = (power[lag] + 0.5 * echo) * Math.exp(-0.5 * (Math.log2(bpm / 115) / 0.75) ** 2);
    if (score > bestScore) { bestScore = score; best = lag; }
  }
  const [l, c, r] = [power[best - 1] || 0, power[best] || 0, power[best + 1] || 0];
  const nudge = l - 2 * c + r ? (0.5 * (l - r)) / (l - 2 * c + r) : 0;
  return { bpm: (FPS * 60) / (best + Math.max(-0.5, Math.min(0.5, nudge))), beat: Math.max(0, c) };
}

/** Raw measurements. `samples` is mono sound at RATE. Returns null for silence or clips under 5 seconds. */
export function measure(samples) {
  const frames = Math.floor((samples.length - SIZE) / HOP);
  if (frames < FPS * 5) return null;
  const re = new Float32Array(SIZE), im = new Float32Array(SIZE);
  const bins = SIZE / 2, hz = RATE / SIZE;
  const note = Array.from({ length: bins }, (_, k) => (k * hz > 60 && k * hz < 2100 ? ((Math.round(12 * Math.log2((k * hz) / 440)) % 12) + 12) % 12 : -1));
  const last = new Float32Array(bins), onsets = new Array(frames).fill(0), notes = new Array(12).fill(0);
  let low = 0, all = 0, centre = 0, weight = 0, square = 0;
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < SIZE; i++) re[i] = samples[f * HOP + i] * hann[i];
    fft(re, im);
    let grow = 0;
    for (let k = 1; k < bins; k++) {
      const p = re[k] * re[k] + im[k] * im[k], mag = Math.sqrt(p), log = Math.log1p(mag * 10), freq = k * hz;
      if (log > last[k]) grow += log - last[k];
      last[k] = log;
      all += p;
      if (freq >= 30 && freq <= 150) low += p;
      centre += freq * mag; weight += mag;
      if (note[k] >= 0) notes[note[k]] += mag;
    }
    onsets[f] = f ? grow / bins : 0;
  }
  for (let i = 0; i < samples.length; i++) square += samples[i] * samples[i];
  const loud = Math.sqrt(square / samples.length);
  if (loud < 1e-4 || !all) return null;
  let major = -1, minor = -1;
  for (let s = 0; s < 12; s++) { major = Math.max(major, matches(notes, MAJOR, s)); minor = Math.max(minor, matches(notes, MINOR, s)); }
  return {
    ...tempo(onsets), loud: 20 * Math.log10(loud), bass: low / all, centre: centre / weight, tone: major - minor,
    busy: onsets.reduce((a, b) => a + b, 0) / frames,
  };
}

const clamp = (x) => Math.round(Math.max(0, Math.min(1, x)) * 100) / 100;
/** The measurements on 0 to 1 scales, set from about 65 real chart songs and classics. */
export function scaled(m) {
  const beat = clamp((m.beat - 0.15) / 0.6);
  return {
    bpm: Math.round(m.bpm), beat,
    bass: clamp(m.bass / 0.7),
    bright: clamp((m.centre - 1300) / 1900),
    tone: clamp((m.tone + 0.28) / 0.6),
    energy: clamp(0.45 * clamp((m.loud + 22) / 14) + 0.35 * clamp((m.busy - 0.12) / 0.19) + 0.2 * beat),
  };
}
