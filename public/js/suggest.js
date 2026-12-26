// Suggestions under a text box while someone types: phrases to search for, and songs to pick straight away.
import { h, icon, art } from './dom.js';
import * as music from './sources.js';
import { parseLink, songKey } from './parse.js';

let count = 0;

/**
 * Wraps `input` and shows suggestions under it.
 * onWords(text) runs when a phrase is picked, onSong(song) when a song is. `verb` says what picking a song does.
 */
export function suggest(input, { onWords, onSong, verb }) {
  const id = `suggest-${++count}`;
  const list = h('ul', { id, class: 'suggest-list', role: 'listbox', 'aria-label': 'Suggestions', hidden: true });
  Object.entries({ role: 'combobox', autocomplete: 'off', 'aria-autocomplete': 'list', 'aria-controls': id, 'aria-expanded': 'false' }).forEach(([k, v]) => input.setAttribute(k, v));
  let run = 0, timer, active = -1;
  const many = input.tagName === 'TEXTAREA';
  // In the big box, only the line being typed counts.
  const text = () => (many ? input.value.slice(0, input.selectionStart).split('\n').pop() : input.value).trim();

  const close = () => {
    run++;
    clearTimeout(timer);
    list.hidden = true;
    list.replaceChildren();
    mark(-1);
    input.setAttribute('aria-expanded', 'false');
  };
  const mark = (i) => {
    active = i;
    [...list.children].forEach((el, n) => el.setAttribute('aria-selected', String(n === i)));
    const el = list.children[i];
    if (el) { input.setAttribute('aria-activedescendant', el.id); el.scrollIntoView({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
  };
  const option = (pick, ...content) => h('li', { role: 'option', 'aria-selected': 'false', class: 'suggestion', onpointerdown: (e) => e.preventDefault(), onclick: () => { close(); pick(); } }, content);
  const show = (songs, phrases) => {
    const seen = new Set();
    const unique = songs.filter((s) => !seen.has(songKey(s)) && seen.add(songKey(s))).slice(0, 5);
    const kept = list.children[active]?.dataset.is;
    list.replaceChildren(
      ...phrases.slice(0, 4).map((p) => { const el = option(() => onWords(p), icon('search', 18), h('span', { class: 'row-title' }, p)); el.dataset.is = p; return el; }),
      ...unique.map((s) => {
        const el = option(() => onSong(s), art(s), h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, s.title), h('span', { class: 'row-sub' }, s.artist)), h('span', { class: 'suggest-verb' }, verb));
        el.dataset.is = s.id;
        return el;
      }));
    [...list.children].forEach((el, i) => { el.id = `${id}-${i}`; });
    mark(kept ? [...list.children].findIndex((el) => el.dataset.is === kept) : -1);
    const wasHidden = list.hidden;
    list.hidden = !list.children.length;
    input.setAttribute('aria-expanded', String(!list.hidden));
    // On a phone, bring the box to the top so the suggestions have room.
    if (wasHidden && !list.hidden && matchMedia('(max-width: 999px)').matches && !input.closest('dialog')) list.parentElement.scrollIntoView({ block: 'start' });
  };

  input.addEventListener('input', () => {
    const q = text();
    if (q.length < 2 || parseLink(q) || /^https?:/i.test(q)) return close();
    const mine = ++run;
    clearTimeout(timer);
    const own = music.searchOwn(q, 2);
    if (own.length && list.hidden) show(own, []);
    timer = setTimeout(async () => {
      const phrases = await music.completions(q).catch(() => []);
      if (mine !== run) return;
      if (phrases.length || own.length) show(own, phrases);
      // Song search only knows whole words, so ask it for the finished phrase.
      const songs = await music.quickSongs(phrases[0] || q).catch(() => []);
      if (mine === run) show([...own, ...songs], phrases);
    }, 250);
  });
  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    const n = list.children.length;
    if (e.key === 'ArrowDown') { e.preventDefault(); mark((active + 1) % n); }
    else if (e.key === 'ArrowUp' && (active >= 0 || !many)) { e.preventDefault(); mark(active <= 0 ? n - 1 : active - 1); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); list.children[active].click(); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  input.addEventListener('blur', close);
  return { box: h('div', { class: 'suggest' }, input, list), close };
}
