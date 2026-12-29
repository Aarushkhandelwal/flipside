import { h, icon, iconButton, art, glow, time, sheet, toast, attempt } from './dom.js';
import {
  state, kv, load as loadStore, on, playlist, songsOf, isMine, addTo, removeFrom, createPlaylist, updatePlaylist, deletePlaylist,
  setMatch, setSetting, saved, placeIn, backup, restore, shiftOf, addShift,
} from './store.js';
import * as music from './sources.js';
import * as play from './player.js';
import { parseLink, parseSongList, songKey, inviteLink, readInvite } from './parse.js';
import { qrPath } from './qr.js';
import { rank, searchText } from './match.js';
import { suggest } from './suggest.js';
import { findLyrics } from './lyrics.js';
import * as discover from './discover.js';
import { draggable, dragging as holdingSong, setupDrag } from './drag.js';
import { openKaraoke, closeKaraoke, singing } from './karaoke.js';
import * as auto from './lists.js';
import { VIBES, traits, artistsOf } from './taste.js';
import { PERIODS } from './stats.js';

const { player } = play;
const $ = (id) => document.getElementById(id);
const main = $('main');
const small = matchMedia('(max-width: 999px)');
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const SERVICE = { spotify: 'Spotify', youtube: 'YouTube' };

// ================= songs in lists =================

/** Lets a song be dragged from wherever it's shown. */
const liftable = (el, song, more) => draggable(el, { songs: [song], title: song.title, art: song.art, ...more });
const clean = ({ sound, surprise, auto: suggested, ...song }) => song;

const KIND = { youtube: 'YouTube', audius: 'Audius', file: 'Your file' };

function row(song, { songs, index, playlistId } = {}) {
  const start = () => (songs ? play.playSongs(songs, index) : play.playSongs([song]));
  const el = h('li', { class: 'row', dataset: { id: song.id } },
    h('button', { type: 'button', class: 'row-main', 'aria-label': `Play ${song.title}${song.artist ? ` by ${song.artist}` : ''}`, onclick: start },
      art(song),
      h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, song.title),
        h('span', { class: 'row-sub' }, [song.artist, KIND[song.src]].filter(Boolean).join(' · ')))),
    song.dur ? h('span', { class: 'row-dur' }, time(song.dur)) : null,
    heart(song),
    iconButton('more', `More for ${song.title}`, () => songMenu(song, playlistId), { size: 20 }));
  if (player.queue.current?.id === song.id) el.classList.add('current');
  return liftable(el, song, { playlistId });
}

const rows = (songs, playlistId) => h('ul', { class: 'rows' }, songs.map((song, index) => row(song, { songs, index, playlistId })));

function heart(song) {
  const button = iconButton('heart', '', () => {
    if (!isMine(song.id)) { addTo('mine', [song]); saved(song, 'mine'); return toast('Added to Liked Songs.'); }
    if (song.src === 'file' && !state.playlists.some((p) => p.id !== 'mine' && p.songIds.includes(song.id))) return confirmFileDelete(song, 'mine');
    removeFrom('mine', song.id);
    toast('Removed from Liked Songs.', { label: 'Undo', run: () => addTo('mine', [song]) });
  }, { size: 20, class: 'heart' });
  button.dataset.song = song.id;
  paintHeart(button);
  return button;
}
function paintHeart(button) {
  const mine = isMine(button.dataset.song);
  button.replaceChildren(icon(mine ? 'heartFull' : 'heart', 20));
  button.classList.toggle('on', mine);
  button.setAttribute('aria-label', mine ? 'Remove from Liked Songs' : 'Add to Liked Songs');
  button.title = button.getAttribute('aria-label');
}

function confirmFileDelete(song, playlistId) {
  sheet('Delete this song?', (close) => [
    h('p', {}, `"${song.title}" is stored only in this browser. Removing it from its last playlist deletes the copy here. The original file on your device isn't touched.`),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'button danger', onclick: () => { removeFrom(playlistId, song.id); close(); } }, 'Delete song'),
      h('button', { type: 'button', class: 'button quiet', onclick: close }, 'Keep it')),
  ]);
}

function card(song, songs, index) {
  return liftable(h('li', { class: 'card', dataset: { id: song.id } },
    h('button', { type: 'button', class: 'card-main', 'aria-label': `Play ${song.title} by ${song.artist}`, onclick: () => play.playSongs(songs, index) },
      h('span', { class: 'card-art' }, art(song), h('span', { class: 'card-play' }, icon('play', 24))),
      h('span', { class: 'row-title' }, song.title), h('span', { class: 'row-sub' }, song.artist),
      song.sound && h('span', { class: 'card-why' }, [song.surprise && 'New for you', ...traits(song.sound), `${song.sound.bpm}\u00a0BPM`].filter(Boolean).slice(0, 3).join(' · '))),
    iconButton('more', `More for ${song.title}`, () => songMenu(song), { size: 20 })), song);
}

function scroller(title, note, list) {
  const move = (way) => () => list.scrollBy({ left: way * list.clientWidth * 0.8, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  return h('section', { class: 'shelf' },
    h('div', { class: 'shelf-head' }, h('div', {}, h('h2', {}, title), note && h('p', {}, note)),
      h('div', { class: 'arrows' }, iconButton('left', `Scroll ${title} back`, move(-1)), iconButton('right', `Scroll ${title} forward`, move(1)))),
    list);
}
const shelf = (title, note, songs) => scroller(title, note, h('ul', { class: 'cards' }, songs.map((s, i) => card(s, songs, i))));

const chartList = (title, note, songs) => scroller(title, note, h('ol', { class: 'chart' }, songs.map((song, i) =>
  liftable(h('li', { class: 'chart-row', dataset: { id: song.id } },
    h('button', { type: 'button', class: 'row-main', 'aria-label': `Number ${i + 1}: play ${song.title} by ${song.artist}`, onclick: () => play.playSongs(songs, i) },
      h('span', { class: 'rank' }, String(i + 1)), art(song),
      h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, song.title), h('span', { class: 'row-sub' }, song.artist))),
    iconButton('more', `More for ${song.title}`, () => songMenu(song), { size: 20 })), song))));

function songMenu(song, playlistId) {
  const item = (label, run) => h('button', { type: 'button', class: 'menu-item', onclick: run }, label);
  sheet(song.title, (close) => {
    const then = (fn) => () => { close(); fn(); };
    return [
      song.artist && h('p', { class: 'muted' }, song.artist),
      h('div', { class: 'menu' },
        item('Add to playlist…', () => pickPlaylist(song)),
        item('Play next', then(() => queueSongs([song], true))),
        item('Add to queue', then(() => queueSongs([song], false))),
        item('Play similar songs', then(() => playSimilar(song))),
        item('Sing it (karaoke)', then(() => sing(song))),
        song.artist && item(`Go to ${leadOf(song)}`, then(() => go(artistPath(leadOf(song))))),
        item('Not for me', then(() => notForMe(song))),
        player.queue.current?.id === song.id && item('Sleep timer…', () => sleepSheet()),
        song.src === 'match' && item('Choose another version…', () => chooseVersion(song)),
        song.src === 'match' && item('Find remixes…', then(() => go(`search?q=${encodeURIComponent(`${song.title} remix`)}`))),
        ...(playlistId && ownOrder(playlist(playlistId)) ? [['Move up', -1], ['Move down', 2]] : []).map(([label, by]) => {
          const at = playlist(playlistId).songIds.indexOf(song.id), last = playlist(playlistId).songIds.length - 1;
          return (by < 0 ? at > 0 : at >= 0 && at < last) && item(label, then(() => placeIn(playlistId, [song], at + by)));
        }),
        playlistId && item('Remove from this playlist', then(() => {
          const p = playlist(playlistId);
          const lastCopy = song.src === 'file' && !state.playlists.some((x) => x !== p && x.songIds.includes(song.id));
          if (lastCopy) return confirmFileDelete(song, playlistId);
          removeFrom(playlistId, song.id);
          toast(`Removed from ${p.name}.`, { label: 'Undo', run: () => addTo(playlistId, [song]) });
        }))),
    ];
  });
}

const leadOf = (song) => (song.artist || '').split(/,|&|;| feat\.? | x /i)[0].trim();
const artistPath = (name) => `artist/${encodeURIComponent(name)}`;

function sleepSheet() {
  sheet('Sleep timer', (close) => {
    const option = (label, when) => h('button', { type: 'button', class: 'menu-item', onclick: () => { play.setSleep(when); close(); toast(when ? `Music stops ${when === 'song' ? 'after this song' : `in ${label}`}.` : 'Sleep timer is off.'); } }, label);
    const { at, afterSong } = play.sleep;
    return [
      h('p', { class: 'muted' }, at ? `Music stops in ${plural(Math.max(1, Math.round((at - Date.now()) / 60e3)), 'minute')}.` : afterSong ? 'Music stops after this song.' : 'The music fades out and stops by itself.'),
      h('div', { class: 'menu' }, [15, 30, 45, 60, 90].map((m) => option(`${m} minutes`, m)), option('After this song', 'song'), (at || afterSong) && option('Turn off', 0)),
    ];
  });
}

function queueSongs(songs, next) {
  const empty = !player.queue.current;
  const ended = player.finished;
  songs = songs.map(clean);
  if (next) player.queue.playNext(songs); else player.queue.add(songs);
  play.queueChanged();
  if (empty) play.load();
  else if (ended) play.next(); // the music had run out, so go on with this
  else {
    const before = player.queue.mine.length - songs.length;
    toast(next || !before ? (songs.length > 1 ? `${plural(songs.length, 'song')} play next.` : 'Plays next.') : `Added to your queue, after ${plural(before, 'song')}.`);
  }
}

async function playSimilar(song) {
  toast('Finding similar songs…');
  const songs = await attempt(null, null, () => discover.similar(song, 20));
  if (songs?.length) play.playSongs([song, ...songs], 0);
  else if (songs) toast('Nothing similar turned up for this one.');
}

function notForMe(song) {
  discover.notForMe(song);
  if (homeCache?.picks) homeCache.picks.songs = homeCache.picks.songs.filter((s) => s.id !== song.id);
  document.querySelectorAll('.card[data-id]').forEach((el) => el.dataset.id === song.id && el.remove());
  if (player.queue.current?.id === song.id && player.queue.upcoming.length) play.next();
  toast('Got it. You\'ll see fewer songs like this.');
}

function pickPlaylist(song) {
  sheet('Add to playlist', (close) => {
    const add = (p) => { saved(song, p.id); toast(addTo(p.id, [song]) ? `Added to ${p.name}.` : `Already in ${p.name}.`); close(); };
    const name = h('input', { type: 'text', placeholder: 'New playlist name', maxlength: '80', required: true, 'aria-label': 'New playlist name' });
    return [
      h('div', { class: 'menu' }, state.playlists.map((p) => h('button', { type: 'button', class: 'menu-item', onclick: () => add(p) }, p.name))),
      h('form', { class: 'inline-form', onsubmit: (e) => { e.preventDefault(); if (name.value.trim()) add(createPlaylist(name.value.trim())); } },
        name, h('button', { class: 'button' }, 'Create')),
    ];
  });
}

// ================= choosing which recording plays =================

function chooseVersion(song, reason = '') {
  sheet(music.hasKey() ? 'Choose a version' : 'Get the full song', (close) => {
    const results = h('div', {});
    const use = (match) => {
      setMatch(song.id, match);
      close();
      if (player.queue.current?.id === song.id) play.load(song);
      else play.playSongs([song]);
    };
    const option = (s) => h('li', { class: 'row' }, h('button', { type: 'button', class: 'row-main', onclick: () => use({ src: s.src, ref: s.ref }) },
      art(s), h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, s.title), h('span', { class: 'row-sub' }, `${s.artist} · ${KIND[s.src]}`))),
    s.dur ? h('span', { class: 'row-dur' }, time(s.dur)) : null);

    const q = h('input', { type: 'search', value: searchText(song), 'aria-label': 'Search for a version' });
    const find = async () => {
      results.replaceChildren(h('p', { class: 'muted' }, 'Searching…'));
      const [videos, free] = await Promise.all([
        music.hasKey() ? music.searchYouTube(q.value).catch((e) => { toast(e.message); return []; }) : [],
        music.searchAudius(q.value, 8).catch(() => []),
      ]);
      const ranked = rank(song, videos.map((v) => ({ ...v, channel: v.artist })));
      const all = [...ranked, ...free];
      results.replaceChildren(all.length ? h('ul', { class: 'rows' }, all.map(option)) : h('p', { class: 'muted' }, 'Nothing found. Try different words, or paste a link below.'));
    };
    const link = h('input', { type: 'text', inputmode: 'url', placeholder: 'https://youtu.be/…', 'aria-label': 'YouTube link' });
    find();
    return [
      h('p', {}, h('strong', {}, song.title), song.artist ? ` by ${song.artist}` : ''),
      reason && h('p', { class: 'note' }, reason),
      !music.hasKey() && h('div', { class: 'note' },
        h('p', {}, h('strong', {}, 'To hear full songs:')),
        song.id.startsWith('sp:') && h('p', {}, h('a', { href: 'https://accounts.spotify.com/login', target: '_blank', rel: 'noopener' }, 'Sign in to Spotify'), ' in this same browser, then reload Flipside. Spotify then usually plays the whole song.'),
        h('p', {}, h('a', { href: '#settings', onclick: close }, 'Add a free YouTube key'), ' once, and every song finds its full version by itself.'),
        h('p', {}, 'Or paste a YouTube link for just this song.')),
      h('form', { class: 'inline-form', onsubmit: (e) => {
        e.preventDefault();
        const target = parseLink(link.value);
        if (target?.service === 'youtube' && target.kind === 'video') use({ src: 'youtube', ref: target.id });
        else toast('Paste a link to one YouTube video.');
      } }, link, h('button', { class: 'button' }, 'Use link')),
      h('p', {}, h('a', { href: `https://www.youtube.com/results?search_query=${encodeURIComponent(searchText(song))}`, target: '_blank', rel: 'noopener' }, 'Look for it on YouTube')),
      h('form', { class: 'inline-form', onsubmit: (e) => { e.preventDefault(); find(); } }, q, h('button', { class: 'button quiet' }, 'Search')),
      results,
    ];
  });
}

on('unmatched', ({ song, message }) => chooseVersion(song, message));

// ================= pages =================

const page = (title, ...content) => [h('h1', {}, title), ...content];

function home() {
  const library = state.playlists.reduce((n, p) => n + p.songIds.length, 0);
  const slot = h('div', { class: 'stack' });
  const wall = h('div', { class: 'wall', 'aria-hidden': 'true' });
  const recent = state.history.map((x) => x.song);
  fillHome(slot, wall);
  return [
    h('section', { class: 'hero' }, h('div', { class: 'wall-clip' }, wall), h('div', { class: 'hero-text' }, library || recent.length
      ? [h('h1', {}, 'What do you want to hear?'), searchForm('').form,
        library > 0 && h('div', { class: 'actions' }, h('button', { type: 'button', class: 'button quiet', onclick: shuffleEverything }, icon('shuffle', 20), 'Shuffle all my songs'),
          h('button', { type: 'button', class: 'button quiet', onclick: newPlaylist }, icon('add', 20), 'New playlist'))]
      : [h('h1', {}, 'Bring your music over'),
        h('p', {}, 'Paste a Spotify or YouTube playlist, add songs from your device, or search for something to play right now.'),
        h('div', { class: 'actions' }, h('a', { class: 'button', href: '#add' }, 'Add music'), h('button', { type: 'button', class: 'button quiet', onclick: newPlaylist }, icon('add', 20), 'New playlist'))])),
    recent.length > 1 ? shelf('Played lately', '', recent.slice(0, 16)) : null,
    slot,
  ];
}

function shuffleEverything() {
  const seen = new Set();
  const all = state.playlists.flatMap(songsOf).filter((s) => !seen.has(s.id) && seen.add(s.id));
  player.queue.setShuffle(true);
  play.playSongs(all);
}

let homeCache = null;
const fillWall = (wall, songs) => {
  const covers = [...new Set(songs.map((s) => s.art).filter(Boolean))].slice(0, 24);
  if (covers.length < 12) return;
  while (covers.length < 24) covers.push(...covers.slice(0, 24 - covers.length));
  if (wall.dataset.shown === covers.join()) return;
  wall.dataset.shown = covers.join();
  wall.replaceChildren(...covers.map((src) => h('img', { src, alt: '', onerror: (e) => { e.target.style.visibility = 'hidden'; } })));
};

/** Shows the last suggestions at once, then looks for new ones when they're getting old or enough has been learned. */
async function fillHome(slot, wall, fresh = false) {
  const { country } = state.settings;
  homeCache ||= await kv.get('home').catch(() => null) || null;
  if (homeCache?.country !== country) homeCache = null;
  const { listens } = discover.summary();
  const age = Date.now() - (homeCache?.at || 0);
  const stale = age > 3 * 3600e3 || (!homeCache.picks.songs.length && state.history.length) || (listens - (homeCache.listens || 0) >= 8 && age > 5 * 60e3);
  homeCache ||= { country, at: 0, picks: { because: [], songs: [] }, top: [], free: [] };
  const parts = { mixes: h('div', {}), charts: h('div', {}), picks: h('div', {}), top: h('div', {}), free: h('div', {}) };
  const looking = (stale || fresh) && !homeCache.picks.songs.length && (state.history.length > 0 || Object.keys(state.songs).length > 0);
  const paint = (name) => { if (slot.isConnected) paintHome(parts, wall, name, () => fillHome(slot, wall, true)); };
  repaintLists = () => { paint('mixes'); paint('charts'); };
  if (!fresh && listens !== homeCache.listens) homeCache.picks.songs = discover.rearrange(homeCache.picks.songs);
  slot.replaceChildren(...Object.values(parts));
  await null; // the page puts `slot` in place first
  Object.keys(parts).forEach(paint);
  if (looking) parts.picks.replaceChildren(h('p', { class: 'muted', role: 'status' }, 'Listening to songs to find some you\'ll like…'));
  else if (!homeCache.top.length) parts.top.replaceChildren(h('p', { class: 'muted' }, 'Finding music…'));
  if (!stale && !fresh) return;
  const cache = homeCache;
  await Promise.all([
    music.chart().then((c) => { cache.top = c.songs.slice(0, 24); cache.topKind = c.kind; }).catch(() => {}).then(() => paint('top')),
    music.trending().then((songs) => { cache.free = songs; }).catch(() => {}).then(() => paint('free')),
    discover.recommend().then((p) => { if (p.songs.length) cache.picks = p; }).catch((err) => console.warn(err)).then(() => paint('picks')),
  ]);
  auto.refreshMixes();
  cache.at = cache.top.length ? Date.now() : 0;
  cache.listens = listens;
  kv.set('home', cache).catch(() => {});
  if (!cache.top.length && !cache.free.length) parts.top.replaceChildren(h('p', { class: 'muted' }, 'Couldn\'t load suggestions. Check your internet connection. Your own files still play.'));
}

let repaintLists = () => {};

// ----- playlists that make themselves -----

/** A list's cover: its first song's art in two colours, with the name on top. */
function mixArt(list, className = 'mixart') {
  return h('div', { class: className, style: `--hue:${list.hue}`, 'aria-hidden': 'true' },
    list.art && h('img', { src: list.art, alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => e.target.remove() }),
    h('div', { class: 'mixart-text' }, h('b', {}, list.big), h('span', {}, list.small)));
}
const listTile = (list) => draggable(h('a', { class: 'tile', href: `#mix/${list.id}` }, mixArt(list), h('span', { class: 'row-title' }, list.name), h('span', { class: 'row-sub' }, list.note)), { songs: list.songs, title: list.name, art: list.art, listId: list.id });
const listShelf = (title, note, lists) => scroller(title, note, h('ul', { class: 'cards wide' }, lists.map((l) => h('li', { class: 'card' }, listTile(l)))));

/** Someone new has nothing to learn from yet, so ask who they like. */
const isNew = () => !discover.picked().length && discover.summary().listens < 5 && Object.keys(state.songs).length < 5;

function artistPicker(done) {
  const chosen = new Map(discover.picked().map((name) => [name.toLowerCase(), name]));
  const grid = h('ul', { class: 'faces' });
  const count = h('p', { class: 'muted', role: 'status' });
  const say = () => { count.textContent = chosen.size ? `${plural(chosen.size, 'artist')} chosen.${chosen.size < 3 ? ' Choose at least 3.' : ''}` : 'Choose at least 3.'; };
  const shown = new Set();
  const face = (name, src, first) => {
    const key = name.toLowerCase();
    if (!name || shown.has(key)) return;
    shown.add(key);
    const button = h('button', { type: 'button', class: 'face', 'aria-pressed': String(chosen.has(key)), onclick: () => {
      if (!chosen.delete(key)) chosen.set(key, name);
      button.setAttribute('aria-pressed', String(chosen.has(key)));
      say();
    } }, art({ art: src, name }), h('span', {}, name));
    grid[first ? 'prepend' : 'append'](h('li', {}, button));
  };
  discover.picked().forEach((name) => face(name, ''));
  const charts = auto.chartLists();
  const from = [...(charts.find((l) => l.id === 'top100')?.songs || []), ...(charts.find((l) => l.id === 'trending-world')?.songs || []).slice(0, 12)];
  for (const song of from) if (shown.size < 24) face(leadOf(song), song.art);
  const q = h('input', { type: 'search', placeholder: 'Add another artist', 'aria-label': 'Add another artist' });
  say();
  return h('div', { class: 'picker' }, grid, count,
    h('form', { class: 'inline-form', onsubmit: (e) => {
      e.preventDefault();
      const text = q.value.trim();
      if (text) attempt(e.submitter, 'Finding…', async () => {
        const [song] = (await music.searchSongs(text, { attribute: 'artistTerm', limit: 5 })).filter((s) => s.artist.toLowerCase().includes(text.toLowerCase()));
        if (!song) throw new Error('Couldn\'t find that artist. Check the spelling.');
        const name = song.artist.split(/,|&/).map((a) => a.trim()).find((a) => a.toLowerCase().includes(text.toLowerCase())) || leadOf(song);
        chosen.set(name.toLowerCase(), name);
        if (shown.has(name.toLowerCase())) [...grid.querySelectorAll('.face')].find((b) => b.textContent.toLowerCase() === name.toLowerCase())?.setAttribute('aria-pressed', 'true');
        else face(name, song.art, true);
        q.value = '';
        say();
      });
    } }, q, h('button', { class: 'button quiet' }, 'Add')),
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'button', onclick: () => {
      if (chosen.size < 3) return toast('Choose at least 3 artists.');
      discover.setPicked([...chosen.values()]);
      if (homeCache) homeCache.at = 0;
      auto.refreshMixes(true);
      done();
    } }, 'Make my playlists')));
}
const pickArtists = () => sheet('Artists you like', (close) => artistPicker(() => { close(); go('home'); }));

const making = () => h('p', { class: 'muted', role: 'status' }, 'Making playlists for you. They show up one by one, in about a minute…');

function mixPage(id) {
  const list = auto.findList(id);
  if (!list) return page(auto.building ? 'Almost ready' : 'Not ready yet', auto.building ? making() : h('p', {}, 'This playlist makes itself once Flipside knows a bit more about what you like. ', h('a', { href: '#home' }, 'Back to Home')));
  const { songs } = list;
  const pinned = state.settings.pins.includes(id);
  const holiday = list.facts && auto.hasHoliday(list);
  const save = () => {
    const p = createPlaylist(`${list.name}, ${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`);
    addTo(p.id, songs.map(({ sound, surprise, ...s }) => s));
    toast(`Saved a copy as ${p.name}.`, { label: 'Open', run: () => go(`playlist/${p.id}`) });
  };
  const move = (s) => {
    const by = list.moves?.[s.id];
    if (!by) return null;
    return by === 'new' ? h('span', { class: 'move new' }, 'New') : h('span', { class: by > 0 ? 'move up' : 'move down', 'aria-label': `${by > 0 ? 'Up' : 'Down'} ${plural(Math.abs(by), 'place')}` }, `${by > 0 ? '▲' : '▼'} ${Math.abs(by)}`);
  };
  return [
    h('header', { class: 'list-head' }, glow(list.art), mixArt(list, 'mixart big'),
      h('div', {}, h('h1', {}, list.name), h('p', { class: 'muted' }, `${list.note} ${plural(songs.length, 'song')}, updated ${ago(list.at)}.`),
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'button', onclick: () => { player.queue.setShuffle(false); play.playSongs(songs, 0); } }, icon('play', 18), 'Play'),
          h('button', { type: 'button', class: 'button quiet', onclick: () => { player.queue.setShuffle(true); play.playSongs(songs); } }, icon('shuffle', 18), 'Shuffle'),
          h('button', { type: 'button', class: 'button quiet', 'aria-pressed': String(pinned), onclick: () => {
            setSetting('pins', pinned ? state.settings.pins.filter((x) => x !== id) : [...state.settings.pins, id]);
            toast(pinned ? 'Removed from your library.' : 'Added to your library. It keeps updating itself.');
            render();
          } }, pinned ? 'Remove from library' : 'Add to library'),
          h('button', { type: 'button', class: 'button quiet', onclick: save }, 'Save a copy')))),
    holiday && h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !state.settings.holiday, onchange: (e) => { setSetting('holiday', !e.target.checked); render(); } }), 'Hide Christmas songs from charts'),
    list.ranked
      ? h('ol', { class: 'rows' }, songs.map((song, i) => liftable(h('li', { class: song.id === player.queue.current?.id ? 'chart-row current' : 'chart-row', dataset: { id: song.id } },
        h('button', { type: 'button', class: 'row-main', 'aria-label': `Number ${i + 1}: play ${song.title} by ${song.artist}`, onclick: () => play.playSongs(songs, i) },
          h('span', { class: 'rank' }, String(i + 1)), art(song), h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, song.title), h('span', { class: 'row-sub' }, song.artist))),
        move(song), song.dur ? h('span', { class: 'row-dur' }, time(song.dur)) : null, heart(song), iconButton('more', `More for ${song.title}`, () => songMenu(song), { size: 20 })), song)))
      : rows(songs),
  ];
}

on('lists', () => {
  const { name, id } = route();
  if (name === 'home') repaintLists();
  else if (name === 'library') render();
  else if (name === 'mix' && main.dataset.at !== String(auto.findList(id)?.at)) render();
  paintNav();
});

// ----- one artist -----

function artistPage(name) {
  const out = h('div', { class: 'stack' }, h('p', { class: 'muted', role: 'status' }, 'Finding their songs…'));
  const head = h('header', { class: 'list-head' }, h('div', {}, h('h1', {}, name)));
  (async () => {
    const [found, near] = await Promise.all([
      music.searchSongs(name, { attribute: 'artistTerm', limit: 60 }).catch((err) => { toast(err.message); return []; }),
      music.related(name).catch(() => []),
    ]);
    if (!out.isConnected) return;
    const wanted = name.toLowerCase();
    const songs = found.filter((s) => artistsOf(s.artist).includes(wanted));
    const list = songs.length ? songs : found.filter((s) => s.artist.toLowerCase().includes(wanted));
    const liked = () => discover.picked().some((a) => a.toLowerCase() === wanted);
    const like = h('button', { type: 'button', class: 'button quiet', onclick: () => {
      discover.setPicked(liked() ? discover.picked().filter((a) => a.toLowerCase() !== wanted) : [...discover.picked(), name]);
      toast(liked() ? `You'll get more like ${name}, starting with tomorrow's mixes.` : `${name} no longer steers your mixes.`);
      like.textContent = liked() ? 'Following' : 'Follow';
    } }, liked() ? 'Following' : 'Follow');
    if (list.length) {
      head.replaceChildren(glow(list[0].art), art({ art: list[0].art, name }, 'art big round'), h('div', {}, h('h1', {}, name), h('p', { class: 'muted' }, `${plural(list.length, 'popular song')}`),
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'button', onclick: () => { player.queue.setShuffle(false); play.playSongs(list, 0); } }, icon('play', 18), 'Play'),
          h('button', { type: 'button', class: 'button quiet', onclick: () => { player.queue.setShuffle(true); play.playSongs(list); } }, icon('shuffle', 18), 'Shuffle'),
          h('button', { type: 'button', class: 'button quiet', onclick: () => playSimilar(list[0]) }, 'Similar songs'), like)));
    }
    out.replaceChildren(...[
      near.length > 0 && h('section', {}, h('div', { class: 'shelf-head' }, h('h2', {}, 'Similar artists')), h('div', { class: 'chips' }, near.map((a) => h('a', { class: 'chip', href: `#${artistPath(a)}` }, a)))),
      list.length ? h('section', {}, h('div', { class: 'shelf-head' }, h('h2', {}, 'Popular songs')), rows(list)) : h('p', { class: 'muted' }, `No songs found for ${name}.`),
    ].filter(Boolean));
  })();
  return [head, out];
}

let vibe = '';
const soundWords = (f) => [`around ${f.bpm} BPM`, ...traits(f)].join(', ');

function paintHome(parts, wall, name, refresh) {
  const { picks, top, topKind, free } = homeCache;
  fillWall(wall, [...top, ...picks.songs, ...free]);
  const put = (...content) => parts[name].replaceChildren(...content.filter(Boolean));
  if (name === 'mixes') {
    const mixes = auto.mixLists();
    if (isNew() && !auto.building) {
      if (!auto.chartLists().length || parts.mixes.querySelector('.picker')) return; // wait for faces to show, and don't lose choices
      return put(h('section', { class: 'panel wide' }, h('h2', {}, 'Who do you like?'), h('p', { class: 'muted' }, 'Choose a few artists and Flipside makes playlists for you, new every day.'), artistPicker(() => render())));
    }
    return put(mixes.length > 0 && listShelf('Made for you', 'New mixes every day, from what you play and like.', mixes), auto.building && making());
  }
  if (name === 'charts') {
    const lists = auto.chartLists();
    return put(lists.length > 0 && listShelf('Charts and trending', 'These keep themselves up to date.', lists));
  }
  if (name === 'top') put(top.length > 0 && chartList('Popular this week', `${topKind} in ${countryName(state.settings.country)}.`, top));
  if (name === 'free') put(free.length > 0 && shelf('Full songs, no ads', 'Remixes and originals that artists share free on Audius.', free));
  if (name !== 'picks') return;
  if (!picks.songs.length) return put();
  const again = h('button', { type: 'button', class: 'link', onclick: (e) => attempt(e.target, 'Listening…', refresh) }, 'Show different songs');
  const available = Object.entries(VIBES).filter(([, [, fits]]) => picks.songs.filter((s) => s.sound && fits(s.sound)).length > 1);
  if (!available.some(([id]) => id === vibe)) vibe = '';
  const chosen = vibe ? picks.songs.filter((s) => s.sound && VIBES[vibe][1](s.sound)) : picks.songs;
  const chip = (id, label) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(vibe === id), onclick: () => {
    vibe = id;
    paintHome(parts, wall, 'picks', refresh);
    [...parts.picks.querySelectorAll('.chip')].find((el) => el.textContent === label)?.focus();
  } }, label);
  const el = shelf('Picked for you', [picks.sound ? `Your sound: ${soundWords(picks.sound)}. ` : `Because you play ${picks.because.join(', ')}. `, again], chosen.slice(0, 20));
  if (available.length) el.querySelector('.shelf-head').after(h('div', { class: 'chips', role: 'group', 'aria-label': 'Filter by sound' }, chip('', 'All'), available.map(([id, [label]]) => chip(id, label))));
  put(el);
}

let searchRun = 0;
function search(params) {
  const q = params.get('q') || '';
  const { form, input } = searchForm(q);
  const out = h('div', { class: 'results stack' });
  if (q) runSearch(q, out); else out.append(h('p', { class: 'muted' }, 'Can\'t find a remix on Spotify? Search for it here.'));
  if (!q) setTimeout(() => matchMedia('(min-width: 1000px)').matches && input.focus());
  return page('Search', form, out);
}

function searchForm(q) {
  const input = h('input', { type: 'search', value: q, placeholder: 'Song, artist, remix or link', 'aria-label': 'Search', enterkeyhint: 'search' });
  const form = h('form', { class: 'inline-form search-form', role: 'search', onsubmit: (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    if (parseLink(text)) return addText(text, e.submitter);
    input.blur();
    go(`search?q=${encodeURIComponent(text)}`);
  } }, suggest(input, {
    verb: 'Play',
    onSong: (song) => { input.blur(); play.playSongs([song]); },
    onWords: (words) => { input.value = words; form.requestSubmit(); },
  }).box, h('button', { class: 'button' }, 'Search'));
  return { form, input };
}

async function runSearch(q, out) {
  const run = ++searchRun;
  out.append(h('p', { class: 'muted' }, 'Searching…'));
  const words = q.toLowerCase().split(/\s+/);
  const mine = Object.values(state.songs).filter((s) => words.every((w) => `${s.title} ${s.artist}`.toLowerCase().includes(w))).slice(0, 8);
  const problem = [];
  const [songs, free] = await Promise.all([music.searchSongs(q), music.searchAudius(q, 12)].map((p) => p.catch((e) => { problem.push(e.message); return []; })));
  if (run !== searchRun) return;
  const block = (title, note, list) => list.length > 0 && h('section', {}, h('div', { class: 'shelf-head' }, h('h2', {}, title), note && h('p', {}, note)), rows(list));
  const yt = h('section', {});
  const searchVideos = (e) => attempt(e.target, 'Searching…', async () => {
    const list = await music.searchYouTube(q);
    yt.replaceChildren(block('YouTube', '', list) || h('p', { class: 'muted' }, 'YouTube found nothing.'));
  });
  yt.append(h('div', { class: 'shelf-head' }, h('h2', {}, 'YouTube'), h('p', {}, 'Remakes, covers, live versions and everything else.')),
    music.hasKey()
      ? h('button', { type: 'button', class: 'button quiet', onclick: searchVideos }, `Search YouTube for "${q}"`)
      : h('p', { class: 'note' }, 'Searching YouTube needs a free key. ', h('a', { href: '#settings' }, 'Set it up in Settings'), '. You can also paste any YouTube link in the search box.'));
  const who = songs.slice(0, 6).flatMap((s) => s.artist.split(/,|&/)).map((a) => a.trim()).find((a) => a.toLowerCase().includes(q.toLowerCase()) || q.toLowerCase().includes(a.toLowerCase()));
  out.replaceChildren(...[
    who && h('div', {}, h('a', { class: 'button quiet', href: `#${artistPath(who)}` }, `See all songs by ${who}`)),
    block('In your playlists', '', mine),
    block('Songs', '', songs.slice(0, 10)),
    yt,
    block('Full songs, no ads', 'Free on Audius, including fan remixes.', free),
    !songs.length && !free.length && problem.length ? h('p', { class: 'note' }, problem[0]) : null,
  ].filter(Boolean));
}

const pinnedLists = () => state.settings.pins.map(auto.findList).filter(Boolean);
const coverOf = (p) => (p.id === 'mine' ? `${location.origin}/icons/liked.svg` : '') || p.art || songsOf(p).find((s) => s.art)?.art || '';

function library() {
  const tile = (p) => {
    const songs = songsOf(p);
    return h('li', {}, draggable(h('a', { class: 'tile', href: `#playlist/${p.id}`, dataset: { drop: 'list', list: p.id } },
      art({ art: coverOf(p), name: p.name }),
      h('span', { class: 'row-title' }, p.name),
      h('span', { class: 'row-sub' }, [plural(songs.length, 'song'), p.source && `syncs with ${SERVICE[p.source.service]}`].filter(Boolean).join(' · '))), { songs, title: p.name, art: coverOf(p), listId: p.id }));
  };
  const others = auto.allLists().filter((l) => !state.settings.pins.includes(l.id));
  const find = state.playlists.length + state.settings.pins.length > 5 && h('input', { type: 'search', placeholder: 'Find a playlist', 'aria-label': 'Find a playlist', oninput: () => {
    const want = find.value.trim().toLowerCase();
    main.querySelectorAll('.tiles > li').forEach((li) => { li.hidden = !li.textContent.toLowerCase().includes(want); });
  } });
  return page('Library',
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'button', onclick: newPlaylist }, icon('add', 20), 'New playlist'),
      h('a', { class: 'button quiet', href: '#add' }, 'Add music'), find),
    h('ul', { class: 'tiles' }, state.playlists.map(tile), pinnedLists().map((l) => h('li', {}, listTile(l)))),
    others.length > 0 && h('section', { class: 'in-playlist' }, h('h2', {}, 'More that update themselves'), h('ul', { class: 'tiles' }, others.map((l) => h('li', {}, listTile(l))))));
}

function nameSheet(title, value, action, done) {
  sheet(title, (close) => {
    const input = h('input', { type: 'text', value, maxlength: '80', required: true, placeholder: 'Playlist name', 'aria-label': 'Playlist name' });
    setTimeout(() => input.select());
    return h('form', { class: 'inline-form', onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) { close(); done(input.value.trim()); } } }, input, h('button', { class: 'button' }, action));
  });
}
const newPlaylist = () => nameSheet('New playlist', '', 'Create', startPlaylist);
function startPlaylist(name) {
  location.hash = `playlist/${createPlaylist(name).id}`;
  setTimeout(() => finder?.el.querySelector('input').focus(), 100);
}

// The search box inside a playlist. It is kept while songs are added, so the results stay put.
let finder = null;
function songFinder(p) {
  if (finder?.id === p.id) return finder.el;
  const input = h('input', { type: 'search', placeholder: 'Song, artist or link', 'aria-label': `Find songs to add to ${p.name}`, enterkeyhint: 'search' });
  const out = h('div', { class: 'finder-results' });
  let run = 0;
  const pick = (song) => {
    const button = h('button', { type: 'button', class: 'button add', dataset: { pick: song.id }, onclick: () => { saved(song, p.id); addTo(p.id, [song]); } });
    const el = h('li', { class: 'row', dataset: { id: song.id } },
      h('button', { type: 'button', class: 'row-main', 'aria-label': `Play ${song.title} by ${song.artist}`, onclick: () => play.playSongs([song]) }, art(song),
        h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, song.title), h('span', { class: 'row-sub' }, [song.artist, KIND[song.src]].filter(Boolean).join(' · ')))),
      song.dur ? h('span', { class: 'row-dur' }, time(song.dur)) : null, button);
    return liftable(el, song);
  };
  const show = (songs, q) => {
    const seen = new Set();
    const list = songs.filter((s) => !seen.has(songKey(s)) && seen.add(songKey(s)));
    out.replaceChildren(
      h('div', { class: 'finder-head' }, h('p', { class: 'muted' }, list.length ? 'Press Add to put a song in this playlist.' : 'Nothing found. Check the spelling or try the artist\'s name.'),
        h('button', { type: 'button', class: 'link', onclick: () => { run++; input.value = ''; out.replaceChildren(); } }, 'Done')),
      h('ul', { class: 'rows' }, list.map(pick)),
      ...(q && music.hasKey() ? [h('button', { type: 'button', class: 'button quiet', onclick: (e) => attempt(e.currentTarget, 'Searching…', async () => show(await music.searchYouTube(q), q)) }, 'Search YouTube instead')] : []));
    paintPicks();
  };
  const helper = suggest(input, {
    verb: 'Add',
    onSong: (song) => { input.value = ''; saved(song, p.id); toast(addTo(p.id, [song]) ? `Added ${song.title}.` : `${song.title} is already here.`); },
    onWords: (words) => { input.value = words; form.requestSubmit(); },
  });
  const form = h('form', { class: 'inline-form search-form', role: 'search', onsubmit: async (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q) return;
    helper.close();
    if (parseLink(q)) { input.value = ''; addText(q, e.submitter, p.id); return; }
    const mine = ++run;
    out.replaceChildren(h('p', { class: 'muted' }, 'Searching…'));
    const own = music.searchOwn(q, 5);
    let problem = null;
    const [songs, free] = await Promise.all([music.searchSongs(q), music.searchAudius(q, 6)].map((x) => x.catch((err) => { problem = err; return []; })));
    if (mine !== run) return;
    if (!own.length && !songs.length && !free.length && problem) out.replaceChildren(h('p', { class: 'note' }, problem.message));
    else show([...own, ...songs.slice(0, 12), ...free], q);
  } }, helper.box, h('button', { class: 'button' }, 'Search'));
  const fit = songsOf(p).length > 2 && h('div', {}, h('button', { type: 'button', class: 'button quiet', onclick: (e) => attempt(e.currentTarget, 'Listening to this playlist…', async () => {
    const songs = await discover.fitting(songsOf(p));
    if (!songs.length) throw new Error('Nothing turned up. Try again in a minute.');
    run++;
    show(songs, '');
  }) }, 'Suggest songs that fit'));
  const el = h('section', { class: 'finder' }, h('h2', {}, 'Find songs to add'), form, fit, out,
    h('p', { class: 'muted' }, 'You can also ', h('a', { href: `#add?to=${p.id}` }, 'paste a list or add files from this device'), '.'));
  finder = { id: p.id, el };
  return el;
}
function paintPicks() {
  const p = finder && playlist(finder.id);
  if (!p) return;
  finder.el.querySelectorAll('[data-pick]').forEach((b) => {
    const there = p.songIds.includes(b.dataset.pick);
    b.textContent = there ? 'Added' : 'Add';
    b.disabled = there;
  });
}

function playlistPage(id) {
  const p = playlist(id);
  if (!p) return page('Playlist not found', h('p', {}, h('a', { href: '#library' }, 'Back to your library')));
  const songs = sorted(p);
  const linked = p.source && SERVICE[p.source.service];
  const csv = fileInput('.csv,.txt,.tsv,text/csv,text/plain', false, ([file]) => attempt(null, null, async () => {
    const { added } = await music.importList(file, p);
    toast(added ? `Added ${plural(added, 'song')}.` : 'Every song in that file is already here.');
  }));
  const minutes = Math.round(songs.reduce((n, s) => n + (s.dur || 0), 0) / 60);
  return [
    h('header', { class: 'list-head' },
      glow(coverOf(p)),
      art({ art: coverOf(p), name: p.name }, 'art big'),
      h('div', {},
        h('h1', {}, p.name),
        h('p', { class: 'muted' }, [plural(songs.length, 'song'), minutes > 0 && (minutes >= 60 ? `${Math.floor(minutes / 60)} hr ${minutes % 60} min` : `${minutes} min`)].filter(Boolean).join(' · ')),
        h('div', { class: 'actions' },
          songs.length > 0 && h('button', { type: 'button', class: 'button', onclick: () => { player.queue.setShuffle(false); play.playSongs(songs, 0); } }, icon('play', 18), 'Play'),
          songs.length > 0 && h('button', { type: 'button', class: 'button quiet', onclick: () => { player.queue.setShuffle(true); play.playSongs(songs); } }, icon('shuffle', 18), 'Shuffle'),
          linked && h('button', { type: 'button', class: 'button quiet', onclick: (e) => attempt(e.currentTarget, 'Syncing…', async () => {
            const n = await music.syncPlaylist(p);
            toast(n ? `Added ${plural(n, 'new song')} from ${linked}.` : `Nothing new on ${linked}.`);
          }) }, icon('sync', 18), 'Sync now'),
          p.id !== 'mine' && iconButton('more', 'Playlist options', () => playlistMenu(p))))),
    linked && h('p', { class: 'sync-line' }, `New songs you add on ${linked} show up here while Flipside is open. Last checked ${ago(p.syncedAt)}.`),
    p.source?.service === 'spotify' && p.total > p.shown && h('div', { class: 'note' },
      h('p', {}, `This playlist has ${p.total} songs, but Spotify only shows other sites the first ${p.shown}. Songs past number ${p.shown} can't sync by themselves.`),
      h('p', {}, 'For the rest, download the playlist as a CSV from ', h('a', { href: 'https://exportify.net', target: '_blank', rel: 'noopener' }, 'Exportify'), ' and add the file here. For new finds, keep a small Spotify playlist and link that one.'),
      csv.label('Add the CSV file')),
    songFinder(p),
    songs.length > 0 && listTools(p, songs),
  ];
}

const SORTS = {
  added: ['Order added', null], newest: ['Newest first', null],
  title: ['Title', (a, b) => a.title.localeCompare(b.title)], artist: ['Artist', (a, b) => (a.artist || '').localeCompare(b.artist || '') || a.title.localeCompare(b.title)],
  short: ['Shortest first', (a, b) => (a.dur || 1e9) - (b.dur || 1e9)],
};
/** Whether a playlist is showing its own order, so that moving a song by hand makes sense. */
const ownOrder = (p) => !p.sort || p.sort === 'added';
function sorted(p) {
  const songs = songsOf(p), by = SORTS[p.sort]?.[1];
  return p.sort === 'newest' ? songs.reverse() : by ? songs.sort(by) : songs;
}
let filter = { id: null, text: '' };
/** The songs in a playlist, with a filter and sorting once there are enough to need them. */
function listTools(p, songs) {
  if (filter.id !== p.id) filter = { id: p.id, text: '' };
  const box = h('div', { dataset: { list: p.id } });
  const paint = () => {
    // Songs can be dropped at an exact spot only while the list shows its own order.
    const exact = !filter.text.trim() && ownOrder(p);
    box.dataset.drop = exact ? 'place' : 'list';
    if (exact) box.dataset.rows = '.row'; else delete box.dataset.rows;
    const words = filter.text.toLowerCase().split(/\s+/).filter(Boolean);
    const found = songs.filter((s) => words.every((w) => `${s.title} ${s.artist}`.toLowerCase().includes(w)));
    box.replaceChildren(found.length ? rows(found, p.id) : h('p', { class: 'muted' }, 'No song here matches that.'));
  };
  paint();
  const input = h('input', { type: 'search', value: filter.text, placeholder: 'Filter by title or artist', 'aria-label': 'Filter this playlist', oninput: () => { filter.text = input.value; paint(); } });
  const sort = h('select', { 'aria-label': 'Sort songs', onchange: () => updatePlaylist(p.id, { sort: sort.value }) }, Object.entries(SORTS).map(([id, [label]]) => h('option', { value: id }, label)));
  sort.value = SORTS[p.sort] ? p.sort : 'added';
  return h('section', { class: 'in-playlist' }, h('h2', {}, 'In this playlist'), songs.length > 7 && h('div', { class: 'list-tools' }, input, sort), box);
}

function playlistMenu(p) {
  sheet(p.name, (close) => h('div', { class: 'menu' },
    h('button', { type: 'button', class: 'menu-item', onclick: () => { close(); queueSongs(songsOf(p), false); } }, 'Add all to queue'),
    h('button', { type: 'button', class: 'menu-item', onclick: () => nameSheet('Rename playlist', p.name, 'Rename', (name) => updatePlaylist(p.id, { name })) }, 'Rename…'),
    p.source && h('button', { type: 'button', class: 'menu-item', onclick: () => { close(); updatePlaylist(p.id, { source: null, seen: null }); toast('Syncing is off. The songs stay here.'); } }, 'Stop syncing'),
    h('button', { type: 'button', class: 'menu-item danger', onclick: () => sheet(`Delete ${p.name}?`, (done) => [
      h('p', {}, 'This deletes the playlist from Flipside. Songs that are only in this playlist go too, including any files you added from your device. Your playlists on Spotify or YouTube aren\'t touched.'),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'button danger', onclick: () => { deletePlaylist(p.id); done(); go('library'); } }, 'Delete playlist'),
        h('button', { type: 'button', class: 'button quiet', onclick: done }, 'Keep it')),
    ]) }, 'Delete playlist…')));
}

function ago(at) {
  const min = Math.round((Date.now() - (at || 0)) / 60000);
  if (!at) return 'never';
  if (min < 1) return 'just now';
  if (min < 60) return `${plural(min, 'minute')} ago`;
  if (min < 1440) return `${plural(Math.round(min / 60), 'hour')} ago`;
  return new Date(at).toLocaleDateString();
}

// ----- adding music -----

function fileInput(accept, multiple, use) {
  const input = h('input', { type: 'file', accept, multiple, class: 'sr-only', onchange: async () => { const list = [...input.files]; input.value = ''; if (list.length) await use(list); } });
  return { label: (text, cls = 'quiet') => h('label', { class: `button ${cls}` }, input, text) };
}

function addPage(params) {
  const box = h('textarea', { rows: '4', id: 'paste', placeholder: 'https://open.spotify.com/playlist/…\nhttps://youtu.be/…\nArijit Singh - Tum Hi Ho', spellcheck: 'false' });
  const target = h('select', { id: 'target' }, state.playlists.map((p) => h('option', { value: p.id }, p.name)));
  target.value = playlist(params.get('to')) ? params.get('to') : 'mine';
  // Swaps the half-typed line for the picked suggestion.
  const fillLine = (line) => {
    const at = box.selectionStart;
    const before = box.value.slice(0, at), after = box.value.slice(at);
    const start = before.lastIndexOf('\n') + 1;
    const rest = after.includes('\n') ? after.slice(after.indexOf('\n')) : '';
    box.value = `${before.slice(0, start)}${line}${rest}`;
    box.setSelectionRange(start + line.length, start + line.length);
    box.focus();
  };
  const typed = suggest(box, { verb: 'Use', onWords: fillLine, onSong: (s) => fillLine(`${s.artist.replace(/ [-–—] /g, ' ')} - ${s.title}`) });
  const status = h('p', { class: 'muted', role: 'status' });
  const audio = fileInput('audio/*,.mp3,.m4a,.aac,.flac,.ogg,.opus,.wav', true, (list) => attempt(null, null, async () => {
    status.textContent = `Adding ${plural(list.length, 'file')}…`;
    navigator.storage?.persist?.();
    try {
      const { added, bad } = await music.importAudio(list, target.value);
      status.textContent = `Added ${plural(added, 'song')} to ${playlist(target.value).name}.${bad.length ? ` This browser can't play: ${bad.join(', ')}.` : ''}`;
    } catch (err) {
      status.textContent = '';
      throw err.name === 'QuotaExceededError' ? new Error('This browser is out of storage space. Delete some songs and try again.') : err;
    }
  }));
  const csv = fileInput('.csv,.txt,.tsv,text/csv,text/plain', false, ([file]) => attempt(null, null, async () => {
    const { playlist: p, added } = await music.importList(file);
    toast(`Added ${plural(added, 'song')}.`);
    go(`playlist/${p.id}`);
  }));
  const fresh = h('input', { type: 'text', id: 'new-name', maxlength: '80', placeholder: 'Playlist name' });
  return page('Add music',
    h('section', { class: 'panel' },
      h('h2', {}, h('label', { for: 'new-name' }, 'Make a new playlist')),
      h('p', { class: 'muted' }, 'Name it, then search for songs and add them one by one.'),
      h('form', { class: 'inline-form', onsubmit: (e) => { e.preventDefault(); if (fresh.value.trim()) startPlaylist(fresh.value.trim()); else fresh.focus(); } }, fresh, h('button', { class: 'button' }, 'Create'))),
    h('section', { class: 'panel' },
      h('h2', {}, h('label', { for: 'paste' }, 'Paste links or song names')),
      h('p', { class: 'muted' }, 'A Spotify or YouTube playlist becomes a playlist here and keeps syncing. Single songs go one per line.'),
      h('form', { onsubmit: (e) => { e.preventDefault(); typed.close(); addText(box.value, e.submitter, target.value); } }, typed.box,
        h('div', { class: 'actions' }, h('button', { class: 'button' }, 'Add'), h('label', { class: 'inline-label' }, 'Put single songs in ', target)))),
    h('section', { class: 'panel' },
      h('h2', {}, 'Songs from this device'),
      h('p', { class: 'muted' }, 'MP3, M4A, FLAC and more. They stay in this browser, work offline and have no ads.'),
      h('div', { class: 'actions' }, audio.label('Choose songs', '')), status),
    h('section', { class: 'panel' },
      h('h2', {}, 'A long Spotify playlist'),
      h('p', { class: 'muted' }, 'Spotify only shows other sites the first 30 songs. To bring all of them, sign in at ', h('a', { href: 'https://exportify.net', target: '_blank', rel: 'noopener' }, 'Exportify'), ' (a separate free tool), export the playlist, then choose the CSV file here.'),
      h('div', { class: 'actions' }, csv.label('Choose CSV file'))));
}

async function addText(text, button, to = 'mine') {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return toast('Paste a link or type a song name first.');
  if (lines.length > 100) return toast('That\'s a lot at once. Add up to 100 lines at a time, or use a CSV file.');
  await attempt(button, 'Adding…', async () => {
    let added = 0, last = null;
    const failed = [];
    const singles = [];
    for (const line of lines) {
      const link = parseLink(line);
      if (!link && /^https?:\/\//i.test(line)) { failed.push('Only Spotify and YouTube links to a song or playlist work.'); continue; }
      try {
        if (!link) singles.push(...parseSongList(line));
        else if (link.kind === 'playlist') {
          const r = await music.importPlaylist(link);
          added += r.added; last = r.playlist;
        } else singles.push(await music.songFromLink(link));
      } catch (err) {
        failed.push(err.message);
      }
    }
    added += addTo(to, singles);
    if (failed.length) toast(failed.length > 1 ? `${failed.length} lines didn't work. ${failed[0]}` : failed[0]);
    if (added) toast(`Added ${plural(added, 'song')}.`);
    else if (!failed.length) toast('You already have that.');
    if (last || singles.length) go(`playlist/${last?.id || to}`);
  });
}

// ----- stats -----

let period = 'week';
const spent = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} hr ${Math.floor((s % 3600) / 60)} min` : s >= 60 ? `${Math.floor(s / 60)} min` : `${Math.round(s)} sec`);

function stats() {
  const box = h('div', { class: 'stack', id: 'stats' });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Period' }, Object.entries(PERIODS).map(([id, [label]]) =>
    h('button', { type: 'button', class: 'chip', dataset: { period: id }, onclick: () => { period = id; paintStats(); } }, label)));
  setTimeout(paintStats);
  return page('Your stats', chips, box);
}

/** Refreshed after every song, so it's always up to date. */
function paintStats() {
  const box = $('stats');
  if (!box) return;
  document.querySelectorAll('[data-period]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.period === period)));
  const [label, days] = PERIODS[period];
  const { songs, artists, plays, seconds } = discover.topOf(period);
  const top = songs.slice(0, 50), list = top.map((r) => r.song);
  if (!top.length) {
    box.replaceChildren(h('p', { class: 'muted' }, `No plays in the last ${days} days yet. A song counts after 30 seconds, and this page updates after each one.`));
    return;
  }
  const save = () => {
    const p = createPlaylist(`My top songs, ${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`);
    addTo(p.id, list);
    go(`playlist/${p.id}`);
  };
  box.replaceChildren(
    h('div', { class: 'stat-intro' },
      h('p', { class: 'stat-line' }, h('strong', {}, plural(plays, 'play')), ', ', h('strong', {}, plural(songs.length, 'song')), ' and ', h('strong', {}, spent(seconds)), ` in the last ${days} days`),
      h('p', { class: 'muted' }, 'Updates after every song. Suggestions follow this week\'s songs most, then this month\'s, then the year\'s.'),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'button', onclick: () => play.playSongs(list, player.queue.shuffle ? null : 0) }, icon('play', 18), 'Play these'),
        h('button', { type: 'button', class: 'button quiet', onclick: save }, 'Save as playlist'))),
    h('section', {}, h('div', { class: 'shelf-head' }, h('h2', {}, 'Top songs')),
      h('ol', { class: 'rows' }, top.map((r, i) => liftable(h('li', { class: r.song.id === player.queue.current?.id ? 'chart-row current' : 'chart-row', dataset: { id: r.song.id } },
        h('button', { type: 'button', class: 'row-main', 'aria-label': `Number ${i + 1}: play ${r.song.title} by ${r.song.artist}. ${plural(r.plays, 'play')}.`, onclick: () => play.playSongs(list, i) },
          h('span', { class: 'rank' }, String(i + 1)), art(r.song),
          h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, r.song.title), h('span', { class: 'row-sub' }, r.song.artist))),
        h('span', { class: 'row-dur' }, plural(r.plays, 'play')),
        iconButton('more', `More for ${r.song.title}`, () => songMenu(r.song), { size: 20 })), r.song)))),
    h('section', {}, h('div', { class: 'shelf-head' }, h('h2', {}, 'Top artists')),
      h('ol', { class: 'rows' }, artists.slice(0, 10).map((a, i) => h('li', { class: 'chart-row' },
        h('a', { class: 'row-main artist', href: `#${artistPath(a.name)}` }, h('span', { class: 'rank' }, String(i + 1)), h('span', { class: 'row-title' }, a.name)),
        h('span', { class: 'row-dur' }, `${plural(a.plays, 'play')}, ${spent(a.seconds)}`))))),
    h('div', {}, h('button', { type: 'button', class: 'button quiet', onclick: () => sheet('Clear your stats?', (close) => [
      h('p', {}, 'This deletes the play counts for every period. It can\'t be undone.'),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'button danger', onclick: () => { discover.clearPlays(); close(); } }, 'Clear stats'), h('button', { type: 'button', class: 'button quiet', onclick: close }, 'Keep them'))]) }, 'Clear stats')));
}
on('stats', paintStats);
document.addEventListener('visibilitychange', () => document.hidden || paintStats()); // the day may have changed

// ----- settings -----

const COUNTRIES = ['in', 'us', 'gb', 'ca', 'au', 'ae', 'pk', 'bd', 'np', 'lk', 'de', 'fr', 'es', 'it', 'nl', 'se', 'br', 'mx', 'jp', 'kr', 'id', 'ph', 'my', 'sg', 'za', 'ng', 'ke', 'nz', 'ie'];
function countryName(code) {
  try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase()); } catch { return code.toUpperCase(); }
}

function settings() {
  const key = h('input', { type: 'password', id: 'yt-key', value: state.settings.ytKey, autocomplete: 'off', spellcheck: 'false', placeholder: 'Paste your key' });
  const list = [...new Set([state.settings.country, ...COUNTRIES])].sort((a, b) => countryName(a).localeCompare(countryName(b)));
  const country = h('select', { id: 'country', onchange: () => { setSetting('country', country.value); auto.refreshCharts(); } }, list.map((c) => h('option', { value: c }, countryName(c))));
  country.value = state.settings.country;
  const restoreInput = fileInput('.json,application/json', false, ([file]) => attempt(null, null, async () => {
    const text = await file.text();
    const added = restore(text);
    discover.restorePlays(JSON.parse(text).plays);
    toast(`Restored. ${plural(added, 'song')} added.`);
  }));
  const out = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
  return page('Settings',
    h('section', { class: 'panel' },
      h('h2', {}, h('label', { for: 'yt-key' }, 'YouTube key')),
      h('p', {}, music.hasKey() ? 'Your key is saved. Every song now finds its full YouTube version when you play it.' : 'Without a key, songs from Spotify, search and the charts may play only a 30-second preview. With a free key from Google, Flipside finds the full version of each song on YouTube. You set it up once, with no card needed.'),
      h('form', { class: 'inline-form', onsubmit: (e) => {
        e.preventDefault();
        const value = key.value.trim();
        if (!value) { setSetting('ytKey', ''); return toast('Key removed.'); }
        attempt(e.submitter, 'Checking…', async () => {
          await music.checkKey(value);
          setSetting('ytKey', value);
          toast('Key works. You\'re all set.');
          render();
        });
      } }, key, h('button', { class: 'button' }, 'Save key')),
      h('details', { open: !music.hasKey() }, h('summary', {}, 'How to get a key'),
        h('ol', { class: 'steps' },
          h('li', {}, 'Open the ', out('https://console.cloud.google.com/projectcreate', 'Google Cloud console'), ', sign in and create a project. Any name works.'),
          h('li', {}, 'Open the ', out('https://console.cloud.google.com/apis/library/youtube.googleapis.com', 'YouTube Data API v3 page'), ' and press Enable.'),
          h('li', {}, 'Open ', out('https://console.cloud.google.com/apis/credentials', 'Credentials'), ', press Create credentials, then API key.'),
          h('li', {}, 'Copy the key and paste it above.'))),
      h('p', { class: 'muted' }, 'A key finds up to 100 new songs a day. Each song is looked up once and remembered. The key stays in this browser and is only sent to Google.')),
    h('section', { class: 'panel' },
      h('h2', {}, 'Share with family'),
      h('p', {}, music.hasKey() ? 'They scan a code with their phone\'s camera, tap once, and full songs play. They never see or type your key.' : 'Save your YouTube key above first. Then you can make a code that sets up your family\'s phones, so nobody else has to type a key.'),
      music.hasKey() && h('div', { class: 'actions' }, h('button', { type: 'button', class: 'button', onclick: (e) => attempt(e.currentTarget, 'Making the code…', showInvite) }, 'Show the family code'))),
    h('section', { class: 'panel' },
      h('h2', {}, 'Your taste'),
      tasteView(),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: state.settings.radio, onchange: (e) => setSetting('radio', e.target.checked) }), 'Keep playing similar songs when the queue runs out'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: state.settings.study, onchange: (e) => setSetting('study', e.target.checked) }), 'Listen to short clips to learn how songs sound (about half a megabyte each)'),
      h('p', {}, h('label', { class: 'inline-label' }, 'Show charts and search results for ', country))),
    h('section', { class: 'panel' },
      h('h2', {}, 'Move to another device'),
      h('p', { class: 'muted' }, 'Your playlists and stats live in this browser. Save them to a file here, then open Flipside on your phone and load that file. Songs you added from your device and your YouTube key aren\'t in the file. For the key, use the family code above.'),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'button quiet', onclick: saveBackup }, 'Save playlists and stats to a file'), restoreInput.label('Load a file'))),
    h('section', { class: 'panel' },
      h('h2', {}, 'About ads'),
      h('p', {}, 'Flipside has no ads. Audius songs and your own files never have any. YouTube videos play in YouTube\'s own player, and YouTube may show its ads there. Flipside can\'t remove those, and YouTube pauses when your phone screen locks.')));
}

// ----- family invitations: a QR code that carries the YouTube key -----

const onThisComputer = /^(localhost|127\..*|\[::1\])$|\.localhost$/.test(location.hostname);

function qrPicture(text) {
  const { size, d } = qrPath(text);
  const ns = 'http://www.w3.org/2000/svg';
  const make = (tag, attrs) => { const el = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return el; };
  const svg = make('svg', { viewBox: `0 0 ${size} ${size}`, class: 'qr', role: 'img', 'aria-label': 'QR code to set up Flipside on another phone', 'shape-rendering': 'crispEdges' });
  svg.append(make('path', { fill: '#fff', d: `M0 0h${size}v${size}H0z` }), make('path', { fill: '#000', d }));
  return svg;
}

async function showInvite() {
  // "localhost" means "this device" on every device, so phones need this computer's own name.
  let bases = [location.origin];
  if (onThisComputer) {
    const found = await fetch('/api/where').then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!found?.numbers.length) throw new Error('This computer isn\'t on a network. Connect to your Wi-Fi and try again.');
    bases = [found.name, found.numbers[0]];
  }
  let at = 0;
  sheet('Family code', (close) => {
    const link = () => inviteLink(bases[at], { key: state.settings.ytKey, country: state.settings.country });
    const picture = h('div', { class: 'qr-box' });
    const address = h('p', { class: 'muted qr-address' });
    const other = h('button', { type: 'button', class: 'link', onclick: () => { at = 1 - at; paint(); } });
    const why = h('p', { class: 'muted' });
    const paint = () => {
      picture.replaceChildren(qrPicture(link()));
      address.textContent = bases[at].replace(/^https?:\/\//, '');
      other.textContent = at ? 'Go back to the first code' : 'Page won\'t open on that phone? Try the other code';
      why.hidden = !at;
      why.textContent = 'This one opens on every phone, but YouTube blocks many official music videos at an address made of numbers. Use it only if the first code doesn\'t open.';
    };
    paint();
    return [
      picture, address,
      h('ol', { class: 'steps' },
        onThisComputer && h('li', {}, 'Connect their phone to the same Wi-Fi as this computer.'),
        h('li', {}, 'Point its camera at the code and open the link.'),
        h('li', {}, 'Tap Start listening. That\'s it, and it\'s only needed once.')),
      why,
      onThisComputer && h('p', {}, other),
      h('p', { class: 'note' }, 'The code contains your YouTube key, so show it only to people you trust. Everyone shares your roughly 100 new songs a day. To stop sharing, delete the key in ', h('a', { href: 'https://console.cloud.google.com/apis/credentials', target: '_blank', rel: 'noopener' }, 'Google\'s console'), ' and make a new one.'),
      onThisComputer && h('p', { class: 'muted' }, 'Flipside plays on their phones while it\'s running on this computer.'),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'button quiet', onclick: () => navigator.clipboard.writeText(link()).then(() => toast('Link copied. It contains your key, so send it only to family.'), () => toast('This browser didn\'t allow copying.')) }, 'Copy the link instead'),
        h('button', { type: 'button', class: 'button quiet', onclick: close }, 'Done')),
    ];
  });
}

let invite = null;
/** Takes the invitation out of the address bar, so the key isn't left on show. */
function takeInvite() {
  const { name, params } = route();
  if (name !== 'join' || ![...params].length) return;
  invite = readInvite(params);
  history.replaceState(history.state, '', '#join');
}

function joinPage() {
  const home = h('div', { class: 'actions' }, h('a', { class: 'button', href: '#home' }, 'Go to Flipside'));
  if (!invite) return music.hasKey() ? page('You\'re all set', h('p', {}, 'Full songs are already turned on here.'), home) : page('That invitation didn\'t work', h('p', {}, 'Scan the code again, or ask for a new one.'), home);
  if (invite.key === state.settings.ytKey) return page('You\'re all set', h('p', {}, 'This device is already part of the family.'), home);
  const start = (e) => attempt(e.currentTarget, 'Getting ready…', async () => {
    await music.checkKey(invite.key).catch((err) => { throw err.code === 'bad_key' ? new Error('This invitation has stopped working. Ask for a new code.') : err; });
    setSetting('ytKey', invite.key);
    if (invite.country) setSetting('country', invite.country);
    invite = null;
    go('home');
    toast('You\'re all set. Pick a song and enjoy.');
    auto.refreshCharts();
  });
  return page('You\'re invited to Flipside',
    h('p', {}, 'Someone in your family is sharing their music player with you. There\'s no account and nothing to install, and you get your own playlists and suggestions.'),
    music.hasKey() && h('p', { class: 'note' }, 'This replaces the YouTube key saved on this device.'),
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'button', onclick: start }, icon('play', 18), 'Start listening')));
}

/** What Flipside has worked out about the listener, in plain words. */
function tasteView() {
  const { sound, artists, listens, studied } = discover.summary();
  const box = h('div', { class: 'taste' });
  const bar = (label, value, low, high) => h('div', { class: 'taste-row' }, h('span', {}, label), h('span', { class: 'taste-bar', role: 'img', 'aria-label': `${Math.round(value * 100)} out of 100` }, h('i', { style: `width:${Math.round(value * 100)}%` })), h('span', { class: 'muted' }, value < 0.4 ? low : value > 0.6 ? high : 'In between'));
  box.append(...[
    h('p', { class: 'muted' }, sound ? `Learned from ${plural(listens, 'signal')}: songs you finish, skip, repeat and save. ${plural(studied, 'song')} analysed. This stays in this browser.` : 'Play a few songs to the end, or skip ones you don\'t like. Flipside learns the beat, bass and tone you enjoy. What it learns stays in this browser.'),
    sound && h('p', {}, h('strong', {}, `Around ${sound.bpm} BPM`), artists.length ? `, with ${artists.join(', ')} on top` : ''),
    sound && bar('Energy', sound.energy, 'Calm', 'High'), sound && bar('Bass', sound.bass, 'Light', 'Heavy'), sound && bar('Beat', sound.beat, 'Loose', 'Strong'),
    sound && bar('Tone', sound.tone, 'Moody', 'Uplifting'), sound && bar('Brightness', sound.bright, 'Warm', 'Bright'),
    h('div', {}, h('button', { type: 'button', class: 'button quiet', onclick: pickArtists }, 'Choose artists you like')),
    (listens > 0 || discover.picked().length > 0) && h('div', {}, h('button', { type: 'button', class: 'button quiet', onclick: () => sheet('Forget your taste?', (close) => [
      h('p', {}, 'Suggestions start over from your playlists. Your playlists and stats stay.'),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'button danger', onclick: () => { discover.forget(); auto.clearMixes(); homeCache = null; kv.set('home', null).catch(() => {}); close(); render(); } }, 'Forget it'), h('button', { type: 'button', class: 'button quiet', onclick: close }, 'Keep it'))]) }, 'Forget what you learned')),
  ].filter(Boolean));
  return box;
}

function saveBackup() {
  const url = URL.createObjectURL(new Blob([backup({ plays: discover.playsForBackup() })], { type: 'application/json' }));
  h('a', { href: url, download: `flipside-${new Date().toISOString().slice(0, 10)}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ================= moving between pages =================

const TABS = [['home', 'Home', 'home'], ['search', 'Search', 'search'], ['library', 'Library', 'library'], ['add', 'Add', 'add'], ['stats', 'Stats', 'stats'], ['settings', 'Settings', 'settings']];
const go = (path) => { if (location.hash === `#${path}`) render(); else location.hash = path; };

function route() {
  const [path, query] = location.hash.slice(1).split('?');
  const [name, id] = (path || 'home').split('/');
  return { name, id, params: new URLSearchParams(query) };
}

function render() {
  takeInvite();
  const { name, id, params } = route();
  const views = { join: joinPage, home, search: () => search(params), library, add: () => addPage(params), stats, settings, playlist: () => playlistPage(id), mix: () => mixPage(id), artist: () => artistPage(decodeURIComponent(id || '')) };
  main.dataset.page = name;
  main.dataset.at = name === 'mix' ? String(auto.findList(id)?.at) : '';
  main.replaceChildren(...[(views[name] || home)()].flat(Infinity).filter(Boolean));
  paintNav();
}

function paintNav() {
  if (holdingSong()) return; // painted again when the song is let go
  const { name, id } = route();
  $('tabs').replaceChildren(...TABS.map(([path, label, glyph]) =>
    h('a', { href: `#${path}`, title: label, 'aria-current': (name === path || (path === 'library' && (name === 'playlist' || name === 'mix'))) && 'page' }, icon(glyph), h('span', {}, label))));
  $('side-lists').replaceChildren(h('div', { class: 'side-head' }, h('h2', {}, 'Playlists'), iconButton('expand', 'Open your whole library', () => go('library'), { size: 18, class: 'open-library' }), iconButton('add', 'New playlist', newPlaylist, { size: 20, 'data-drop': 'new' })),
    ...state.playlists.map((p) => h('a', { href: `#playlist/${p.id}`, title: p.name, dataset: { drop: 'list', list: p.id }, 'aria-current': id === p.id && 'page' }, art({ art: coverOf(p), name: p.name }), h('span', {}, p.name))),
    ...pinnedLists().map((l) => h('a', { href: `#mix/${l.id}`, title: l.name, 'aria-current': id === l.id && 'page' }, mixArt(l), h('span', {}, l.name))));
}

addEventListener('hashchange', () => { if (route().id !== finder?.id) finder = null; closeKaraoke(); setWide(false); closePlayer(); $('sheet').close(); render(); scrollTo(0, 0); });

on('library', () => {
  const { name } = route();
  if (name === 'library' || name === 'playlist') {
    const focused = finder?.el.contains(document.activeElement) ? document.activeElement : null;
    render();
    paintPicks();
    if (focused?.disabled) focused.closest('li')?.nextElementSibling?.querySelector('.add')?.focus({ preventScroll: true });
    else focused?.focus({ preventScroll: true });
  } else paintNav();
  document.querySelectorAll('.heart').forEach(paintHeart);
});
on('toast', (message) => toast(message));
on('storage-error', () => toast('This browser won\'t let Flipside save. Private windows often block it, so your playlists may not be here next time.'));

// ================= the player =================

const shuffleButton = iconButton('shuffle', 'Shuffle', () => { player.queue.setShuffle(!player.queue.shuffle); play.queueChanged(); });
const repeatButton = iconButton('repeat', 'Repeat', () => {
  const order = ['off', 'all', 'one'];
  player.queue.repeat = order[(order.indexOf(player.queue.repeat) + 1) % 3];
  play.queueChanged();
});
const bigPlay = h('button', { type: 'button', class: 'big-play', onclick: play.toggle });
$('controls').append(shuffleButton, iconButton('prev', 'Previous', play.previous, { size: 28 }), bigPlay, iconButton('next', 'Next', play.next, { size: 28 }), repeatButton);
$('collapse').append(icon('down', 26));

let volumeBefore = 60;
const muteButton = iconButton('volume', 'Mute', () => {
  const now = state.settings.volume;
  if (now) volumeBefore = now;
  showVolume(now ? 0 : volumeBefore);
}, { size: 20 });
function showVolume(value) {
  play.setVolume(value);
  paintVolume();
}
function paintVolume() {
  const value = state.settings.volume;
  $('volume').value = value;
  $('volume').style.setProperty('--fill', `${value}%`);
  muteButton.replaceChildren(icon(value ? 'volume' : 'muted', 20));
  muteButton.setAttribute('aria-label', value ? 'Mute' : 'Unmute');
  muteButton.title = value ? 'Mute' : 'Unmute';
}
$('volume-box').prepend(muteButton);
const lyricsButton = iconButton('mic', 'Lyrics', () => toggleSide('lyrics'), { size: 20 });
const queueButton = iconButton('list', 'Queue', () => toggleSide('queue'), { size: 20 });
const fullButton = iconButton('full', 'Full screen', () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => toast('Full screen isn\'t allowed here.'))), { size: 20 });
const sleepButton = iconButton('moon', 'Sleep timer', sleepSheet, { size: 20 });
const paintSleep = () => {
  const { at, afterSong } = play.sleep;
  sleepButton.classList.toggle('on', Boolean(at || afterSong));
  sleepButton.title = at ? `Music stops in ${plural(Math.max(1, Math.round((at - Date.now()) / 60e3)), 'minute')}` : afterSong ? 'Music stops after this song' : 'Sleep timer';
  sleepButton.setAttribute('aria-label', sleepButton.title);
};
on('sleep', paintSleep);
setInterval(paintSleep, 30e3);
const singButton = iconButton('sing', 'Karaoke', () => sing(), { size: 20 });
$('extras').prepend(singButton, lyricsButton, queueButton, sleepButton);
$('extras').append(fullButton);

const miniPlay = h('button', { type: 'button', class: 'icon mini', onclick: play.toggle });
function paintNow() {
  const song = player.queue.current;
  document.body.classList.toggle('has-song', Boolean(song));
  document.title = song && player.playing ? `${song.title} · Flipside` : 'Flipside';
  $('cover').replaceChildren(art(song || { art: `${location.origin}/icons/icon.svg` }, 'art huge'));
  $('now').replaceChildren(...(song
    ? [liftable(h('button', { type: 'button', class: 'now-text', onclick: openPlayer, 'aria-label': `${song.title}. Open player` },
      art(song), h('span', {}, h('span', { class: 'now-title' }, song.title), h('span', { class: 'row-sub' }, song.artist))), song),
    heart(song), iconButton('list', 'Show the queue', () => { openPlayer(); setView('queue'); setDrawer(true); }, { size: 22, class: 'mini' }), iconButton('sing', 'Karaoke', () => sing(), { size: 22, class: 'full-only phone-only' }), iconButton('more', 'More for this song', () => songMenu(song), { size: 20, class: 'full-only' }), miniPlay, iconButton('next', 'Next', play.next, { class: 'mini' })]
    : [h('p', { class: 'muted' }, 'Nothing playing yet. Pick a song to start.')]));
  $('glow').replaceChildren(glow(song?.art));
  document.querySelectorAll('.row[data-id], .card[data-id], .chart-row[data-id]').forEach((el) => el.classList.toggle('current', el.dataset.id === song?.id));
}

function paintState() {
  const { playing, loading, engine } = player;
  for (const [button, size] of [[bigPlay, 30], [miniPlay, 26]]) {
    button.replaceChildren(icon(playing ? 'pause' : 'play', size));
    button.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    button.classList.toggle('loading', loading);
  }
  $('player').dataset.engine = engine || 'none';
  $('player').classList.toggle('playing', playing);
  const note = $('preview-note');
  note.hidden = !player.preview;
  if (player.preview && !note.firstChild) note.append('30-second preview ', h('button', { type: 'button', class: 'link', onclick: () => chooseVersion(player.queue.current) }, 'Get the full song'));
  const song = player.queue.current;
  document.title = song && playing ? `${song.title} · Flipside` : 'Flipside';
}

// ----- the side panel: slides in from the right on computers, up from the bottom on phones -----

function paintSide() {
  const { sideOpen, sideWidth } = state.settings;
  const drawer = document.body.classList.contains('drawer-open');
  document.body.classList.toggle('side-open', sideOpen);
  document.body.style.setProperty('--side', `${sideWidth}px`);
  $('side-size').setAttribute('aria-valuenow', sideWidth);
  $('side').inert = !small.matches && !sideOpen;
  $('queue').inert = $('lyrics').inert = small.matches && !drawer;
  $('drawer-grip').setAttribute('aria-expanded', String(drawer));
  $('drawer-grip').setAttribute('aria-label', drawer ? 'Hide the queue and lyrics' : 'Show the queue and lyrics');
  for (const [button, name] of [[lyricsButton, 'lyrics'], [queueButton, 'queue']]) {
    button.classList.toggle('on', sideOpen && view === name);
    button.setAttribute('aria-pressed', String(sideOpen && view === name));
  }
}
function toggleSide(name) {
  const open = !(state.settings.sideOpen && view === name);
  if (!open) setWide(false);
  if (open !== state.settings.sideOpen) document.body.classList.add('slides');
  setSetting('sideOpen', open);
  if (open) setView(name); else paintSide();
}
function setDrawer(open) {
  document.body.classList.toggle('drawer-open', open);
  paintSide();
}
small.addEventListener('change', paintSide);

const setWidth = (px) => { state.settings.sideWidth = Math.round(Math.max(300, Math.min(620, innerWidth - navPx() - 340, px))); paintSide(); };
/** Makes an edge draggable, with a mouse, a finger or the arrow keys. */
function edge(el, { drag, step, done }) {
  el.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    document.body.classList.add('sizing');
    const move = (ev) => drag(ev.clientX);
    el.addEventListener('pointermove', move);
    el.addEventListener('lostpointercapture', () => {
      el.removeEventListener('pointermove', move);
      document.body.classList.remove('sizing');
      done();
    }, { once: true });
  });
  el.addEventListener('keydown', (e) => {
    const by = { ArrowLeft: -20, ArrowRight: 20 }[e.key];
    if (!by) return;
    e.preventDefault();
    step(by);
    done();
  });
}
edge($('side-size'), { drag: (x) => setWidth(innerWidth - x), step: (by) => setWidth(state.settings.sideWidth - by), done: () => setSetting('sideWidth', state.settings.sideWidth) });

/** The panel on the right can fill the window, for reading lyrics from across the room. */
function setWide(on) {
  if (on === document.body.classList.contains('wide')) return;
  if (on && !state.settings.sideOpen) setSetting('sideOpen', true);
  document.body.classList.toggle('wide', on);
  wideButton.replaceChildren(icon(on ? 'shrink' : 'expand', 18));
  wideButton.title = on ? 'Back to the small panel' : 'Fill the window';
  wideButton.setAttribute('aria-label', wideButton.title);
  if (on && player.queue.current) setView('lyrics');
  paintSide();
  sung.line = -1; // scroll the words back into place
}

// ----- the sidebar: drag its edge, or shrink it to icons -----
const SLIM = 76;
const navPx = () => (state.settings.navSlim ? SLIM : state.settings.navWidth);
const navButton = iconButton('panel', 'Shrink the sidebar', () => { state.settings.navSlim = !state.settings.navSlim; paintNavSize(); saveNav(); }, { size: 20 });
$('nav-head').append(navButton);
const saveNav = () => { setSetting('navWidth', state.settings.navWidth); setSetting('navSlim', state.settings.navSlim); };
function paintNavSize() {
  const { navSlim } = state.settings;
  document.body.classList.toggle('slim-nav', navSlim);
  document.body.style.setProperty('--nav', `${navPx()}px`);
  $('nav-size').setAttribute('aria-valuenow', navPx());
  navButton.title = navSlim ? 'Open the sidebar' : 'Shrink the sidebar';
  navButton.setAttribute('aria-label', navButton.title);
}
function setNav(px) {
  state.settings.navSlim = px < 160;
  if (!state.settings.navSlim) state.settings.navWidth = Math.round(Math.max(200, Math.min(420, innerWidth - (state.settings.sideOpen ? state.settings.sideWidth : 0) - 340, px)));
  paintNavSize();
}
edge($('nav-size'), { drag: setNav, step: (by) => setNav(state.settings.navSlim ? (by > 0 ? 200 : SLIM) : state.settings.navWidth + by <= 180 ? SLIM : state.settings.navWidth + by), done: saveNav });

// Drag the top of the drawer, or tap it.
$('drawer-grip').addEventListener('click', () => setDrawer(!document.body.classList.contains('drawer-open')));
$('drawer-head').addEventListener('pointerdown', (e) => {
  if (!small.matches || e.button) return;
  const head = e.currentTarget, side = $('side');
  const wasOpen = document.body.classList.contains('drawer-open');
  const hidden = side.offsetHeight - head.offsetHeight;
  let moved = false, y = e.clientY, speed = 0, last = e.timeStamp;
  const move = (ev) => {
    if (!moved && Math.abs(ev.clientY - e.clientY) < 7) return;
    if (!moved) { moved = true; head.setPointerCapture(ev.pointerId); side.style.transition = 'none'; }
    speed = (ev.clientY - y) / Math.max(1, ev.timeStamp - last);
    y = ev.clientY; last = ev.timeStamp;
    side.style.transform = `translateY(${Math.max(0, Math.min(hidden, (wasOpen ? 0 : hidden) + ev.clientY - e.clientY))}px)`;
  };
  const end = () => {
    head.removeEventListener('pointermove', move);
    removeEventListener('pointerup', end);
    removeEventListener('pointercancel', end);
    if (!moved) return;
    side.style.transition = side.style.transform = '';
    const travelled = y - e.clientY;
    setDrawer(Math.abs(speed) > 0.4 ? speed < 0 : Math.abs(travelled) > hidden / 3 ? travelled < 0 : wasOpen);
  };
  head.addEventListener('pointermove', move);
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
});

let dragging = false;
function paintTime() {
  const { time: at, dur } = play.position();
  if (!dragging) $('seek').value = dur ? (at / dur) * 1000 : 0;
  const shown = dragging ? ($('seek').value / 1000) * dur : at;
  $('seek').style.setProperty('--fill', `${$('seek').value / 10}%`);
  $('player').style.setProperty('--progress', `${$('seek').value / 10}%`);
  $('time').textContent = time(shown);
  $('dur').textContent = time(dur);
  $('seek').setAttribute('aria-valuetext', `${time(shown)} of ${time(dur)}`);
}
$('seek').addEventListener('input', () => { dragging = true; paintTime(); });
$('seek').addEventListener('change', () => { dragging = false; play.seek(($('seek').value / 1000) * play.position().dur); paintTime(); });
setInterval(() => document.hidden || paintTime(), 500);

$('volume').addEventListener('input', (e) => showVolume(Number(e.target.value)));

function paintQueue() {
  if (holdingSong()) return; // painted again when the song is let go
  const q = player.queue;
  shuffleButton.classList.toggle('on', q.shuffle);
  shuffleButton.setAttribute('aria-pressed', q.shuffle);
  repeatButton.classList.toggle('on', q.repeat !== 'off');
  repeatButton.dataset.mode = q.repeat;
  const label = { off: 'Repeat is off', all: 'Repeating the queue', one: 'Repeating this song' }[q.repeat];
  repeatButton.setAttribute('aria-label', label);
  repeatButton.title = label;

  const upcoming = q.upcoming;
  const line = (item, i) => {
    const { song, qid } = item;
    return liftable(h('li', { class: 'queue-row', dataset: { qid } },
      h('button', { type: 'button', class: 'grip', 'aria-label': `Move ${song.title}. Use the up and down arrow keys.`, onkeydown: (e) => {
        const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
        if (!step) return;
        e.preventDefault();
        q.move(qid, Math.max(0, i + step));
        play.queueChanged();
        document.querySelector(`[data-qid="${qid}"] .grip`)?.focus();
      } }, icon('grip', 18)),
      h('button', { type: 'button', class: 'row-main', 'aria-label': `Play ${song.title}`, onclick: () => play.jump(qid) }, art(song),
        h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, song.title), h('span', { class: 'row-sub' }, song.artist))),
      iconButton('close', `Remove ${song.title} from the queue`, () => { q.remove(qid); play.queueChanged(); }, { size: 18 })), song, { qid });
  };
  // Three parts: songs queued by hand, the rest of what's playing, and suggestions.
  const kindOf = (item, i) => (i < q.mine.length ? 'mine' : item.song.auto ? 'auto' : 'rest');
  const HEADS = { mine: 'Your queue', rest: 'Then', auto: 'Suggested for you' };
  const shown = upcoming.slice(0, 150);
  const list = h('ul', { class: 'queue-list' }, shown.map((item, i) => {
    const kind = kindOf(item, i);
    return [(!i || kindOf(shown[i - 1], i - 1) !== kind) && h('li', { class: 'queue-head' }, kind === 'rest' && !i ? 'Next' : HEADS[kind]), line(item, i)];
  }));
  clearButton.hidden = view !== 'queue' || !upcoming.length;
  const top = $('queue').scrollTop;
  $('queue').replaceChildren(...[
    upcoming.length ? list : h('p', { class: 'muted' }, state.settings.radio && q.current ? 'The queue is empty. Drag songs here, or choose Add to queue in a song\'s menu.' : 'Songs you add to the queue show up here. You can also drag them in.'),
    upcoming.length > 150 && h('p', { class: 'muted' }, `And ${plural(upcoming.length - 150, 'more song')}.`),
  ].filter(Boolean));
  $('queue').scrollTop = top;
}

// ----- the queue and the lyrics share one spot -----

let view = 'queue';
const clearButton = h('button', { type: 'button', class: 'link', onclick: () => { player.queue.clearUpcoming(); play.queueChanged(); } }, 'Clear');
const viewButtons = [['queue', 'Up next'], ['lyrics', 'Lyrics']].map(([name, label]) =>
  h('button', { type: 'button', class: 'side-tab', 'aria-pressed': String(name === view), 'aria-controls': name, dataset: { view: name }, onclick: () => { setView(name); if (small.matches) setDrawer(true); } }, label));
const wideButton = iconButton('expand', 'Fill the window', () => setWide(!document.body.classList.contains('wide')), { size: 18 });
const hideButton = iconButton('panelRight', 'Hide this panel', () => { if (document.body.classList.contains('wide')) setWide(false); else toggleSide(view); }, { size: 18 });
$('side-tabs').append(...viewButtons, clearButton, h('span', { class: 'side-tools' }, wideButton, hideButton));

function setView(name) {
  view = name;
  paintSide();
  viewButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === name)));
  $('queue').hidden = name !== 'queue';
  $('lyrics').hidden = name !== 'lyrics';
  clearButton.hidden = name !== 'queue' || !player.queue.upcoming.length;
  paintLyrics();
}

let sung = { id: null, words: null, why: '', line: -1 };
function jumpTo(line) {
  handsOff = 0;
  play.seek(Math.max(0, line.at + shiftOf(sung.id)));
  if (!player.playing && !player.loading) play.toggle();
}
let handsOff = 0; // someone is scrolling the words, so don't pull them back yet
for (const type of ['wheel', 'touchmove', 'pointerdown']) $('lyrics').addEventListener(type, () => { handsOff = Date.now() + 4000; }, { passive: true });

async function paintLyrics() {
  const song = player.queue.current;
  if (view !== 'lyrics' || !song || sung.id === song.id) return;
  const mine = sung = { id: song.id, words: null, why: '', line: -1 };
  const say = (...content) => $('lyrics').replaceChildren(h('p', { class: 'muted', role: 'status' }, content));
  $('lyrics').scrollTop = 0;
  say('Looking for the lyrics…');
  try {
    const words = await findLyrics(song, song.dur || (player.preview ? 0 : play.position().dur));
    if (sung !== mine) return;
    if (!words) say('Lyrics not available for this song.');
    else if (!words.lines.some(Boolean)) say(words.instrumental ? 'This song has no words. It\'s instrumental.' : 'Lyrics not available for this song.');
    else { mine.words = words; followLyrics(); }
  } catch (err) {
    if (sung !== mine) return;
    say(err.message, ' ', h('button', { type: 'button', class: 'link', onclick: () => { sung = { id: null }; paintLyrics(); } }, 'Try again'));
  }
}

function shiftLyrics(by) {
  addShift(sung.id, by);
  sung.line = -1;
  handsOff = 0;
  followLyrics();
}

/** Lights up the line being sung, and lets a tap on any line move the song there. A 30-second preview can't do either. */
function followLyrics() {
  const { words } = sung;
  if (view !== 'lyrics' || !words) return;
  const { time: at, dur } = play.position();
  const timed = words.timed.length > 0 && !player.preview && dur > 31 && Math.abs(dur - words.dur) <= 120;
  const why = timed ? 'timed' : player.preview ? 'preview' : 'plain';
  const box = $('lyrics');
  if (why !== sung.why) {
    sung.why = why;
    sung.line = -1;
    box.replaceChildren(...[
      why === 'preview' && h('p', { class: 'muted' }, 'This is a 30-second preview, so lines can\'t move the song yet. ', h('button', { type: 'button', class: 'link', onclick: () => chooseVersion(player.queue.current) }, 'Get the full song')),
      timed && h('p', { class: 'muted lyric-tools' }, 'Tap a line to go there. Words off?',
        h('button', { type: 'button', class: 'link', onclick: () => shiftLyrics(-1) }, '1 s earlier'), h('button', { type: 'button', class: 'link', onclick: () => shiftLyrics(1) }, '1 s later'), h('button', { type: 'button', class: 'link', onclick: () => sing() }, 'Sing it')),
      h('ol', { class: timed ? 'words timed' : 'words' }, timed
        ? words.timed.map((l) => h('li', {}, h('button', { type: 'button', 'aria-label': l.text ? null : 'Music', onclick: () => jumpTo(l) }, l.text || '♪')))
        : words.lines.map((l) => h('li', {}, l))),
      h('p', { class: 'muted' }, 'Lyrics from ', h('a', { href: 'https://lrclib.net', target: '_blank', rel: 'noopener' }, 'LRCLIB'), ', added by listeners.'),
    ].filter(Boolean));
  }
  if (!timed) return;
  const line = words.timed.findLastIndex((l) => l.at + shiftOf(sung.id) <= at + 0.25);
  if (line === sung.line) return;
  const items = box.querySelectorAll('.words > li');
  items[sung.line]?.removeAttribute('aria-current');
  sung.line = line;
  const now = items[line];
  if (!now) return;
  now.setAttribute('aria-current', 'true');
  if (Date.now() > handsOff) box.scrollTo({ top: now.offsetTop - box.clientHeight / 2 + now.offsetHeight / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
setInterval(() => document.hidden || followLyrics(), 250);

// ----- dragging songs to playlists, the queue, or a new spot -----

$('queue').dataset.drop = 'queue';
$('queue').dataset.rows = '.queue-row';
document.querySelector('.bar').dataset.drop = 'play';

const queueInView = () => !small.matches && document.body.classList.contains('has-song') && state.settings.sideOpen && view === 'queue';

setupDrag({
  label(data, { type, id, index }) {
    const many = data.songs.length > 1 ? `${plural(data.songs.length, 'song')} ` : '';
    if (type === 'play') return data.qid || small.matches ? null : 'Play now';
    if (type === 'next') return 'Play next';
    if (type === 'queue') return index == null ? 'Add to queue' : data.qid ? 'Move here' : `Queue ${many}here`;
    if (type === 'new') return 'New playlist';
    const p = playlist(id);
    if (!p || data.listId === id || (type === 'list' && data.playlistId === id)) return null;
    const there = data.songs.length === 1 && p.songIds.includes(data.songs[0].id);
    if (type === 'place') return there ? 'Move here' : `Add ${many}here`;
    return there ? `Already in ${p.name}` : `Add ${many}to ${p.name}`;
  },

  drop(data, { type, id, index, before, after }) {
    const songs = data.songs.map(clean), [song] = songs, q = player.queue;
    if (type === 'play') {
      if (songs.length > 1 || !q.current) return play.playSongs(songs);
      q.place(songs, 0); // play it now, then carry on with the queue
      play.queueChanged();
      return play.next();
    }
    if (type === 'next' || (type === 'queue' && index == null)) {
      if (data.qid) q.remove(data.qid);
      return queueSongs(songs, type === 'next');
    }
    if (type === 'queue') {
      // The music may have moved on during the drag, so go by the songs next to the drop, not by counting rows.
      const at = (row) => q.upcoming.findIndex((i) => i.qid === row?.dataset.qid);
      index = at(before) >= 0 ? at(before) : at(after) + 1;
      const from = data.qid ? at({ dataset: data }) : -1;
      if (from >= 0) q.move(data.qid, index > from ? index - 1 : index);
      else if (data.qid) return; // it started playing meanwhile
      else if (!q.current || player.finished) return queueSongs(songs, true);
      else q.place(songs, index);
      return play.queueChanged();
    }
    if (type === 'new') return nameSheet('New playlist', songs.length > 1 ? data.title : '', 'Create', (name) => { const p = createPlaylist(name); if (songs.length === 1) saved(song, p.id); addTo(p.id, songs); toast(`Added to ${name}.`, { label: 'Open', run: () => go(`playlist/${p.id}`) }); });
    const p = playlist(id);
    if (type === 'place') {
      const added = placeIn(id, songs, index);
      if (added && songs.length === 1) saved(song, id);
      return added ? toast(`Added ${plural(added, 'song')}.`) : undefined;
    }
    const added = addTo(id, songs);
    if (added && songs.length === 1) saved(song, id);
    toast(!added ? `Already in ${p.name}.` : songs.length > 1 ? `Added ${plural(added, 'song')} to ${p.name}.` : `Added to ${p.name}.`);
  },

  /** Phones have no sidebar, so everything to drop on slides up. On a computer it's only needed when the queue isn't showing. */
  tray(data, { grip }) {
    if (grip || (!small.matches && queueInView())) return null;
    const spot = (drop, glyph, label, more) => h('div', { class: 'tray-spot', dataset: { drop, ...more?.data } }, more?.art || icon(glyph, 22), h('span', {}, label));
    return h('div', { class: 'tray', 'aria-hidden': 'true' },
      h('div', { class: 'tray-main' }, spot('next', 'next', 'Play next'), spot('queue', 'list', 'Add to queue')),
      small.matches && h('div', { class: 'tray-lists' }, spot('new', 'add', 'New playlist'),
        state.playlists.filter((p) => p.id !== data.listId && p.id !== data.playlistId).map((p) => spot('list', '', p.name, { data: { list: p.id }, art: art({ art: coverOf(p), name: p.name }) }))));
  },

  tap(data) { if (data.songs.length === 1 && !data.listId) songMenu(data.songs[0], data.playlistId); },
  end() { paintQueue(); paintNav(); },
});

function openPlayer() {
  if (!small.matches) { setSetting('sideOpen', true); paintSide(); return; }
  if (document.body.classList.contains('player-open')) return;
  document.body.classList.add('player-open');
  history.pushState({ player: true }, '');
}
function closePlayer() { document.body.classList.remove('player-open'); setDrawer(false); }
$('collapse').addEventListener('click', () => (history.state?.player ? history.back() : closePlayer()));
addEventListener('popstate', () => { if (history.state?.sing) return; closeKaraoke(); if (!history.state?.player) closePlayer(); });

/** Opens karaoke, playing the song first if it isn't already. */
function sing(song) {
  if (song && player.queue.current?.id !== song.id) {
    if (!player.queue.current) play.playSongs([song]);
    else { player.queue.place([clean(song)], 0); play.queueChanged(); play.next(); }
  } else if (!player.playing && !player.loading) play.toggle();
  const behind = [$('nav'), $('nav-size'), main, document.querySelector('.bar'), $('collapse'), $('side')];
  behind.forEach((x) => { x.inert = true; });
  openKaraoke(() => { behind.forEach((x) => { x.inert = false; }); paintSide(); paintLyrics(); });
}

on('song', () => { paintNow(); paintState(); paintLyrics(); });
on('queue', () => { paintQueue(); paintNow(); paintLyrics(); });
on('player', paintState);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
    if (singing()) { if (history.state?.sing) history.back(); else closeKaraoke(); return; }
    if (document.body.classList.contains('wide')) { setWide(false); return; }
  }
  if (e.target.closest('input, textarea, select, button, a, dialog, summary') || e.ctrlKey || e.metaKey || e.altKey) return;
  const { time: at } = play.position();
  const keys = { ' ': play.toggle, ArrowRight: () => play.seek(at + 10), ArrowLeft: () => play.seek(Math.max(0, at - 10)), n: play.next, p: play.previous, k: () => sing(), s: () => shuffleButton.click(), l: () => lyricsButton.click(), q: () => queueButton.click(), m: () => muteButton.click() };
  if (keys[e.key] && player.queue.current) { e.preventDefault(); keys[e.key](); }
});

// ================= keeping linked playlists in step =================

let lastSync = 0;
let syncing = false;
async function syncAll() {
  if (syncing || document.hidden || Date.now() - lastSync < 2 * 60e3) return;
  syncing = true;
  lastSync = Date.now();
  for (const p of state.playlists.filter((x) => x.source)) {
    try {
      const n = await music.syncPlaylist(p);
      if (n) toast(`${plural(n, 'new song')} from ${SERVICE[p.source.service]} in ${p.name}.`);
    } catch (err) {
      console.warn('Sync', p.name, err.message);
    }
  }
  syncing = false;
}

// ================= start =================

await loadStore();
await play.restoreSession();
await discover.loadTaste();
play.countUnfinished();
await auto.loadLists();
paintVolume();
paintNavSize();
paintSide();
render();
paintQueue();
paintNow();
paintState();
paintTime();
syncAll();
setInterval(syncAll, 5 * 60e3);
auto.refreshCharts().then(() => route().name === 'home' || auto.refreshMixes()); // on Home, mixes wait for the page's own suggestions
const keepFresh = () => { if (!document.hidden) auto.refreshCharts().then(() => auto.refreshMixes()); };
setInterval(keepFresh, 30 * 60e3);
document.addEventListener('visibilitychange', keepFresh);
document.addEventListener('visibilitychange', syncAll);
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {});
