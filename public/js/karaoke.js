// The karaoke screen: big words that fill as they're sung, a microphone, a score, and versions without the singer.
// The microphone's sound never leaves this device.

import { h, icon, iconButton, time, sheet, toast } from './dom.js';
import { state, on, setMatch, shiftOf, addShift } from './store.js';
import * as play from './player.js';
import * as music from './sources.js';
import { findLyrics, plainTitle } from './lyrics.js';
import { parseLink } from './parse.js';
import { lineAt, lineEnd, fillOf, waitFor, pitchOf, judge, praise, total, pickBacking } from './sing.js';

const { player } = play;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const el = document.getElementById('karaoke');
let onClose = () => {};
let open = false;
let song = null;
let words = null;
let mode = ''; // 'timed', 'plain', or a message is showing
let line = -1;
let items = [];
let handsOff = 0;

// ---- the screen ----
const title = h('div', { class: 'sing-title' });
const box = h('div', { class: 'sing-words', tabindex: '-1' });
const cue = h('div', { class: 'sing-cue', 'aria-hidden': 'true' });
const trace = h('canvas', { class: 'sing-trace', 'aria-hidden': 'true' });
const micButton = h('button', { type: 'button', class: 'button sing-mic', onclick: () => (mic ? finish() : listen()) });
const playButton = h('button', { type: 'button', class: 'big-play', onclick: play.toggle });
const seek = h('input', { type: 'range', min: '0', max: '1000', value: '0', 'aria-label': 'Position in song' });
const clock = h('span', { class: 'sing-time' });
const versionButton = h('button', { type: 'button', class: 'chip', onclick: switchVoice });
const hearButton = h('button', { type: 'button', class: 'chip', 'aria-pressed': 'false', onclick: () => hearMyself(!hearing) }, 'Hear myself');
const nudge = (label, by) => h('button', { type: 'button', class: 'chip timing', onclick: () => { addShift(shiftId(), by); line = -1; handsOff = 0; } }, label);
let seeking = false;
seek.addEventListener('input', () => { seeking = true; });
seek.addEventListener('change', () => { seeking = false; play.seek((seek.value / 1000) * play.position().dur); });

el.append(
  h('header', { class: 'sing-head' }, title,
    iconButton('full', 'Full screen', () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => toast('Full screen isn\'t allowed here.')))),
    iconButton('close', 'Close karaoke', () => (history.state?.sing ? history.back() : closeKaraoke()))),
  cue, box,
  h('footer', { class: 'sing-foot' },
    trace,
    h('div', { class: 'sing-seek' }, seek, clock),
    h('div', { class: 'sing-controls' }, iconButton('restart', 'Start again', () => { restart(); }), playButton, iconButton('next', 'Next song', play.next), micButton),
    h('div', { class: 'chips' }, versionButton, hearButton, nudge('Words earlier', -0.5), nudge('Words later', 0.5))));

for (const type of ['wheel', 'touchmove', 'pointerdown']) box.addEventListener(type, () => { handsOff = Date.now() + 4000; }, { passive: true });

export const singing = () => open;
export function openKaraoke(closed) {
  if (open || !player.queue.current) return;
  open = true;
  onClose = closed;
  document.body.classList.add('singing');
  el.hidden = false;
  history.pushState({ ...history.state, sing: true }, '');
  paintMic(); paintPlay(); paintVoice(); show();
  el.querySelector('[aria-label="Close karaoke"]').focus({ preventScroll: true });
  keepAwake();
  requestAnimationFrame(frame);
}
export function closeKaraoke() {
  if (!open) return;
  open = false;
  dropMic();
  lessVoiceOff();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  awake?.release().catch(() => {});
  awake = null;
  document.body.classList.remove('singing');
  el.hidden = true;
  song = null;
  onClose();
}

let awake = null;
async function keepAwake() { awake = await navigator.wakeLock?.request('screen').catch(() => null); }
document.addEventListener('visibilitychange', () => open && !document.hidden && keepAwake());

// ---- the words ----
const shiftId = () => (player.version === 'karaoke' ? `k:${song.id}` : song.id); // other versions start at other moments

async function show() {
  const now = player.queue.current;
  if (!open || !now || (song?.id === now.id && mode)) return;
  const mine = song = now;
  words = null; mode = ''; line = -1; items = [];
  title.replaceChildren(h('strong', {}, plainTitle(song.title)), h('span', {}, song.artist || ''));
  const say = (...content) => box.replaceChildren(h('p', { class: 'sing-say', role: 'status' }, content));
  say('Looking for the words…');
  try {
    const found = await findLyrics(song, song.dur || (player.preview ? 0 : play.position().dur));
    if (song !== mine) return;
    if (!found?.lines.some(Boolean)) { mode = 'none'; say(found?.instrumental ? 'This song has no words. It\'s instrumental.' : 'Nobody has added the words of this song yet. You can still sing and record.'); return; }
    words = found;
  } catch (err) {
    if (song === mine) { mode = 'none'; say(err.message, ' ', h('button', { type: 'button', class: 'link', onclick: () => { mode = ''; show(); } }, 'Try again')); }
  }
}

function layOut(next) {
  mode = next;
  line = -1;
  const lines = next === 'timed' ? words.timed : words.lines.map((text) => ({ text }));
  const rows = lines.map((l) => h('li', {}, next === 'timed'
    ? h('button', { type: 'button', 'aria-label': l.text ? null : 'Music', onclick: () => { handsOff = 0; play.seek(Math.max(0, l.at + shiftOf(shiftId()))); if (!player.playing && !player.loading) play.toggle(); } }, h('span', {}, l.text || '♪'))
    : h('span', {}, l.text)));
  items = rows;
  box.replaceChildren(
    next === 'plain' && h('p', { class: 'sing-say' }, player.preview
      ? 'This is a 30-second preview, so the words can\'t follow along. Find a version of the whole song to sing it.'
      : 'These words have no timing, so scroll along yourself.') || '',
    h('ol', { class: next }, rows));
  box.scrollTop = 0;
}

// Players report the time a few times a second. Counting on from the last report keeps the words smooth.
let told = { time: -1, at: 0 };
function smoothTime() {
  const { time: t, dur } = play.position();
  const now = performance.now();
  if (t !== told.time) told = { time: t, at: now };
  return { t: t + (player.playing && !player.loading ? Math.min(0.5, (now - told.at) / 1000) : 0), dur };
}

function frame() {
  if (!open) return;
  requestAnimationFrame(frame);
  const { t, dur } = smoothTime();
  if (!seeking) seek.value = dur ? (t / dur) * 1000 : 0;
  seek.style.setProperty('--fill', `${seek.value / 10}%`);
  clock.textContent = `${time(t)} / ${time(dur)}`;
  drawTrace();
  if (!words) { cue.textContent = ''; return; }
  const fits = words.timed.length && !player.preview && dur > 31 && Math.abs(dur - words.dur) <= 120;
  if (player.loadedId === song.id && mode !== (fits ? 'timed' : 'plain')) layOut(fits ? 'timed' : 'plain');
  else if (!mode) layOut('plain');
  el.classList.toggle('untimed', mode !== 'timed');
  if (mode !== 'timed') { cue.textContent = ''; return; }
  const at = t - shiftOf(shiftId());
  const now = lineAt(words.timed, at);
  if (now !== line) moveTo(now, at);
  if (now >= 0) items[now].style.setProperty('--sung', `${(fillOf(words.timed, now, at, dur) * 100).toFixed(1)}%`);
  const wait = waitFor(words.timed, at, dur);
  if (wait != null) cue.textContent = wait > 3.5 ? `♪ ${Math.ceil(wait)}` : String(Math.max(1, Math.ceil(wait)));
  else if (Date.now() > cheerUntil) cue.textContent = '';
  cue.classList.toggle('soon', wait != null && wait <= 3.5);
}

function moveTo(now, at) {
  if (now < line) { // gone back, so those lines get another chance
    frames = frames.filter((f) => f.t < at);
    for (const i of judged.keys()) if (i >= now) judged.delete(i);
  }
  for (let i = Math.max(0, line); i < now; i++) if (!judged.has(i)) judgeLine(i); // lines that were jumped over have no sound, and don't count
  const from = line;
  line = now;
  items.forEach((item, i) => {
    item.classList.toggle('past', i < now);
    if (i === now) item.setAttribute('aria-current', 'true'); else if (i === from) item.removeAttribute('aria-current');
  });
  const target = items[Math.max(0, now)];
  if (target && Date.now() > handsOff) box.scrollTo({ top: target.offsetTop - box.clientHeight * 0.38 + target.offsetHeight / 2, behavior: calm() || Math.abs(now - from) > 3 ? 'auto' : 'smooth' });
}

// ---- the microphone ----
let mic = null; // { stream, ctx, ear, voice, recorder, chunks }
let frames = [];
let judged = new Map(); // line number -> how it was sung
let cheerUntil = 0;
let hearing = false;
let starting = false;

async function listen() {
  if (starting) return;
  if (!navigator.mediaDevices?.getUserMedia) return toast('The microphone only works at a secure web address (https), or at localhost on this computer.');
  starting = true;
  try {
    // Echo cancelling keeps the music from the speakers out of the microphone.
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (!open) { stream.getTracks().forEach((t) => t.stop()); return; }
    const ctx = new AudioContext();
    const voice = ctx.createMediaStreamSource(stream);
    const ear = ctx.createAnalyser();
    ear.fftSize = 2048;
    voice.connect(ear);
    mic = { stream, ctx, voice, ear, sound: new Float32Array(ear.fftSize), timer: setInterval(hear, 50) };
    stream.getAudioTracks()[0].onended = () => { if (mic?.stream === stream) { dropMic(); toast('The microphone was disconnected.'); } };
    player.holdAtEnd = true;
    newTake();
    toast('Singing! Headphones give the fairest score.');
  } catch (err) {
    toast(err.name === 'NotAllowedError' ? 'Allow the microphone for Flipside in your browser, then try again.' : err.name === 'NotFoundError' ? 'No microphone was found.' : 'The microphone couldn\'t start.');
  } finally {
    starting = false;
    paintMic();
  }
}

function newTake() {
  frames = [];
  judged = new Map();
  if (!mic) return;
  if (mic.recorder && mic.recorder.state !== 'inactive') { mic.recorder.ondataavailable = null; mic.recorder.stop(); }
  mic.chunks = [];
  if (!window.MediaRecorder) return;
  const chunks = mic.chunks;
  mic.recorder = new MediaRecorder(mic.stream);
  mic.recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  mic.recorder.start(1000);
  if (!player.playing) mic.recorder.pause();
}

function hear() {
  if (!mic) return;
  const { recorder } = mic;
  const running = player.playing && !player.loading;
  if (recorder && recorder.state === (running ? 'paused' : 'recording')) recorder[running ? 'resume' : 'pause']();
  mic.ear.getFloatTimeDomainData(mic.sound);
  const { hz, loud } = pitchOf(mic.sound, mic.ctx.sampleRate);
  if (running) frames.push({ t: smoothTime().t - (mode === 'timed' ? shiftOf(shiftId()) : 0), hz: hz && loud > 0.008 ? hz : 0 });
  notes.push(hz && loud > 0.008 ? hz : 0);
  if (notes.length > 160) notes.shift();
}

function judgeLine(i) {
  if (!mic || mode !== 'timed' || !words.timed[i].text) return;
  const from = words.timed[i].at, to = lineEnd(words.timed, i, play.position().dur);
  const how = judge(frames.slice(-600), from, to);
  if (!how) return;
  judged.set(i, how);
  const cheer = praise(how.score);
  if (cheer) { cue.textContent = cheer; cheerUntil = Date.now() + 1400; }
}

function hearMyself(want) {
  if (want && !mic) return toast('Turn the microphone on first.');
  hearing = want;
  hearButton.setAttribute('aria-pressed', String(want));
  if (!mic) return;
  if (!mic.out) { // the voice, with a little echo
    const { ctx, voice } = mic;
    const out = mic.out = ctx.createGain(), echo = ctx.createDelay(1), back = ctx.createGain(), wet = ctx.createGain();
    out.gain.value = 0; echo.delayTime.value = 0.16; back.gain.value = 0.28; wet.gain.value = 0.35;
    voice.connect(out); voice.connect(echo); echo.connect(back); back.connect(echo); echo.connect(wet); wet.connect(out);
    out.connect(ctx.destination);
  }
  mic.out.gain.value = want ? 1 : 0;
  if (want) toast('Use headphones for this, or the speakers will squeal.');
}

function dropMic() {
  if (mic) {
    clearInterval(mic.timer);
    if (mic.recorder && mic.recorder.state !== 'inactive') mic.recorder.stop();
    mic.stream.getTracks().forEach((t) => t.stop());
    mic.ctx.close().catch(() => {});
  }
  mic = null;
  player.holdAtEnd = false;
  hearing = false;
  hearButton.setAttribute('aria-pressed', 'false');
  notes.length = 0;
  paintMic();
}

/** Ends the take and shows how it went. */
async function finish(ended = false) {
  if (!mic) return;
  if (line >= 0 && !judged.has(line)) judgeLine(line);
  if (!ended && player.playing) play.toggle();
  const { recorder, chunks } = mic;
  const sung = song;
  const long = frames.length > 60;
  const score = total([...judged.values()]);
  if (recorder && recorder.state !== 'inactive') await new Promise((r) => { recorder.addEventListener('stop', r, { once: true }); recorder.stop(); });
  dropMic();
  if (!long) return toast('Sing for a few seconds to get a recording.');
  const url = chunks.length ? URL.createObjectURL(new Blob(chunks, { type: recorder.mimeType })) : '';
  const name = `${plainTitle(sung.title)} - my take.${/mp4/.test(recorder?.mimeType) ? 'm4a' : 'webm'}`.replace(/[\\/:*?"<>|]/g, '');
  sheet('Your take', (close) => [
    score
      ? h('div', { class: 'take' }, h('strong', { class: 'take-score' }, String(score.score)),
        h('div', {}, h('p', {}, `You nailed ${score.best} of ${score.lines} ${score.lines === 1 ? 'line' : 'lines'}.`),
          h('p', { class: 'muted' }, `Singing in time: ${score.timing}%. Steady notes: ${score.steady}%.`)))
      : h('p', {}, mode === 'timed' ? 'Sing through a few lines to get a score.' : 'There\'s no score, because the words of this version have no timing.'),
    url && h('audio', { controls: true, src: url, class: 'take-audio', onplay: () => player.playing && play.toggle() }),
    url && h('p', { class: 'muted' }, 'This is your voice only. It isn\'t kept unless you save it.'),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'button', onclick: () => { close(); restart(); listen(); } }, 'Sing again'),
      url && h('a', { class: 'button quiet', href: url, download: name }, 'Save recording'),
      h('button', { type: 'button', class: 'button quiet', onclick: () => { close(); play.next(); } }, 'Next song')),
    score && h('p', { class: 'muted' }, 'The score is about singing at the right moments and holding notes. It can\'t tell whether you hit the song\'s own tune.'),
  ]);
  if (url) document.getElementById('sheet').addEventListener('close', () => setTimeout(() => URL.revokeObjectURL(url), 60e3), { once: true });
}

function restart() {
  handsOff = 0;
  if (player.loadedId) play.seek(0);
  if (!player.playing && !player.loading) play.toggle();
  if (mic) newTake();
}

// Your notes over the last 8 seconds
const notes = [];
function drawTrace() {
  trace.hidden = !mic;
  if (!mic) return;
  const w = trace.width = trace.clientWidth * devicePixelRatio, height = trace.height = trace.clientHeight * devicePixelRatio;
  const g = trace.getContext('2d');
  const y = (hz) => height * (1 - Math.max(0.05, Math.min(0.95, Math.log2(hz / 80) / 3.6)));
  g.lineWidth = 4 * devicePixelRatio; g.lineCap = g.lineJoin = 'round';
  const colour = g.createLinearGradient(0, 0, w, 0);
  colour.addColorStop(0, '#f0588a00'); colour.addColorStop(0.5, '#f0588a'); colour.addColorStop(1, '#ffb224');
  g.strokeStyle = colour;
  g.beginPath();
  notes.forEach((hz, i) => {
    if (!hz) return;
    const x = ((160 - notes.length + i) / 160) * w;
    if (notes[i - 1]) g.lineTo(x, y(hz)); else { g.moveTo(x, y(hz)); g.lineTo(x + 0.1, y(hz)); }
  });
  g.stroke();
}

// ---- without the singer ----
let lowered = false;
function lessVoiceOff() { if (lowered) play.lessVoice(false); lowered = false; }
async function switchVoice() {
  if (player.engine === 'audio' && !player.preview) {
    versionButton.disabled = true;
    lowered = await play.lessVoice(!lowered);
    versionButton.disabled = false;
    return paintVoice();
  }
  if (player.version === 'karaoke') return play.load(song);
  const kept = state.matches[`k:${song.id}`];
  if (kept) return play.load(song, { src: 'youtube', ref: kept.ref, karaoke: true });
  findBacking();
}
function paintVoice() {
  const own = player.engine === 'audio' && !player.preview;
  versionButton.textContent = own ? 'Less of the singer' : player.version === 'karaoke' ? 'Back to the original' : 'Without the singer';
  versionButton.setAttribute('aria-pressed', String(own ? lowered : player.version === 'karaoke'));
}

function findBacking() {
  const wanted = song;
  const ask = `${plainTitle(song.title)} ${(song.artist || '').split(',')[0]} karaoke`;
  sheet('Sing without the singer', (close) => {
    const use = (ref) => { setMatch(`k:${wanted.id}`, { src: 'youtube', ref }); close(); play.load(wanted, { src: 'youtube', ref, karaoke: true }); };
    const link = h('input', { type: 'text', inputmode: 'url', placeholder: 'https://youtu.be/…', 'aria-label': 'YouTube link' });
    const results = h('div', {});
    if (music.hasKey()) {
      results.append(h('p', { class: 'muted' }, 'Searching…'));
      music.searchYouTube(ask).then((videos) => {
        const good = pickBacking(plainTitle(wanted.title), videos);
        results.replaceChildren(good.length
          ? h('div', { class: 'menu' }, good.slice(0, 6).map((v) => h('button', { type: 'button', class: 'menu-item', onclick: () => use(v.ref) }, v.title, h('span', { class: 'row-sub' }, ` · ${v.artist}${v.dur ? ` · ${time(v.dur)}` : ''}`))))
          : h('p', { class: 'muted' }, 'No karaoke version turned up. Look on YouTube, or paste a link below.'));
      }, (err) => results.replaceChildren(h('p', { class: 'muted' }, err.message)));
    }
    return [
      h('p', {}, 'Pick a karaoke video of this song. Flipside remembers it.'),
      results,
      h('p', {}, h('a', { href: `https://www.youtube.com/results?search_query=${encodeURIComponent(ask)}`, target: '_blank', rel: 'noopener' }, 'Look for a karaoke version on YouTube'), ', then paste its link here:'),
      h('form', { class: 'inline-form', onsubmit: (e) => {
        e.preventDefault();
        const target = parseLink(link.value);
        if (target?.service === 'youtube' && target.kind === 'video') use(target.id); else toast('Paste a link to one YouTube video.');
      } }, link, h('button', { class: 'button' }, 'Use link')),
    ];
  });
}

// ---- keeping up with the player ----
function paintMic() {
  micButton.replaceChildren(icon(mic ? 'stop' : 'sing', 20), mic ? 'Finish' : 'Use my microphone');
  micButton.classList.toggle('live', Boolean(mic));
  hearButton.hidden = !mic;
}
function paintPlay() {
  playButton.replaceChildren(icon(player.playing ? 'pause' : 'play', 28));
  playButton.setAttribute('aria-label', player.playing ? 'Pause' : 'Play');
  playButton.classList.toggle('loading', player.loading);
}
on('player', () => { if (open) { paintPlay(); paintVoice(); } });
on('song', () => { if (!open) return; mode = ''; song = null; line = -1; if (mic) newTake(); show(); });
on('song-end', () => { if (open) finish(true); });
