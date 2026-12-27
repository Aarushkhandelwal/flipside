// Small helpers for building the page. Text always goes in as text, never as HTML.

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key in el && typeof value !== 'string') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}

const PATHS = {
  home: 'M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5 20.5 20.5',
  library: 'M5 4v16M10 4v16M14.5 4.5l5 15',
  add: 'M12 5v14M5 12h14',
  moon: 'M19.5 14.2A8 8 0 0 1 9.800 4.500a8 8 0 1 0 9.700 9.700z',
  stats: 'M5 20v-7M12 20V4M19 20v-11',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
  play: '!M7 4.5v15l12.5-7.5z',
  pause: '!M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z',
  next: '!M5 5v14l10-7zM16.5 5H19v14h-2.5z',
  prev: '!M19 5v14L9 12zM5 5h2.5v14H5z',
  shuffle: 'M3 7h3.5c4.5 0 6 10 10.5 10h4M3 17h3.5c1.6 0 2.8-1.3 3.9-3M13.2 9.6C14.3 8 15.5 7 17 7h4M18.5 4 21 7l-2.5 3M18.5 14l2.5 3-2.5 3',
  repeat: 'M4 12V9.5A2.5 2.5 0 0 1 6.5 7H19M16 4l3 3-3 3M20 12v2.5a2.5 2.5 0 0 1-2.5 2.5H5M8 20l-3-3 3-3',
  heart: 'M12 19.5C6 15.5 3.5 12.5 3.5 9.3 3.5 6.8 5.4 5 7.7 5c1.8 0 3.3 1 4.3 2.7C13 6 14.5 5 16.3 5c2.3 0 4.2 1.8 4.2 4.3 0 3.2-2.5 6.2-8.5 10.2z',
  heartFull: '!M12 19.5C6 15.5 3.5 12.5 3.5 9.3 3.5 6.8 5.4 5 7.7 5c1.8 0 3.3 1 4.3 2.7C13 6 14.5 5 16.3 5c2.3 0 4.2 1.8 4.2 4.3 0 3.2-2.5 6.2-8.5 10.2z',
  more: '!M5 10.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6zM12 10.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6zM19 10.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6z',
  close: 'M6 6l12 12M18 6 6 18',
  down: 'M5 9l7 7 7-7',
  mic: 'M14.2 3.6a4 4 0 0 1 6.2 6.2M14.2 3.6a4 4 0 0 0 6.2 6.2M14.2 3.6 5 16.2 4 20l3.8-1L20.4 9.8',
  list: 'M4 5h16v5H4zM4 14.5h16M4 19h16',
  sing: 'M12 3.5a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0v-5a3 3 0 0 0-3-3zM5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3M8.500 21h7',
  stop: '!M6 6h12v12H6z',
  restart: 'M5 12a7.500 7.500 0 1 0 2.500-5.600M7.800 2.800v4h4',
  panel: 'M4 5h16v14H4zM9.500 5v14',
  panelRight: 'M4 5h16v14H4zM14.500 5v14',
  expand: 'M14 4h6v6M20 4l-6.500 6.500M10 20H4v-6M4 20l6.500-6.500',
  shrink: 'M20 10h-6V4M14 10l6.500-6.500M4 14h6v6M10 14l-6.500 6.500',
  full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  muted: 'M4 9.5v5h3.5L12 18.5v-13L7.500 9.5zM16 9.5l5 5M21 9.5l-5 5',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  grip: 'M5 9h14M5 15h14',
  sync: 'M19.5 8A8 8 0 0 0 5 8.5M4.5 4.5v4h4M4.5 16a8 8 0 0 0 14.5-.5M19.5 19.5v-4h-4',
  volume: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11',
};

export function icon(name, size = 22) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const filled = PATHS[name][0] === '!';
  const attrs = { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true', fill: filled ? 'currentColor' : 'none', stroke: filled ? 'none' : 'currentColor', 'stroke-width': 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, v);
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', PATHS[name].replace('!', ''));
  svg.append(path);
  return svg;
}

export const iconButton = (name, label, onclick, extra = {}) =>
  h('button', { type: 'button', ...extra, class: `icon ${extra.class || ''}`, 'aria-label': label, title: label, onclick }, icon(name, extra.size));

export const time = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  const m = Math.floor(s / 60);
  const two = (n) => String(n).padStart(2, '0');
  return m >= 60 ? `${Math.floor(m / 60)}:${two(m % 60)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
};

const showable = (src) => src && (/^(https:|data:image\/)/.test(src) || src.startsWith(location.origin));
/** Cover art, or a record label in a colour of its own when there is none. */
export function art(item, className = 'art') {
  const box = h('div', { class: className });
  const label = () => {
    let hue = 0;
    for (const c of `${item.title || item.name || ''}`) hue = (hue * 31 + c.codePointAt(0)) % 360;
    box.style.setProperty('--hue', hue);
    box.classList.add('label');
  };
  if (showable(item.art)) {
    box.append(h('img', { src: item.art, alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => { e.target.remove(); label(); } }));
  } else label();
  return box;
}

/** Cover art blown up and blurred, used as coloured light behind things. */
export const glow = (src) => h('div', { class: 'glow', 'aria-hidden': 'true' }, showable(src) && h('img', { src, alt: '', onerror: (e) => e.target.remove() }));

const sheetEl = () => document.getElementById('sheet');
/** Opens a dialog. `build(close)` returns its contents. */
export function sheet(title, build) {
  const el = sheetEl();
  const close = () => el.close();
  el.replaceChildren(
    h('div', { class: 'sheet-head' }, h('h2', { id: 'sheet-title' }, title), iconButton('close', 'Close', close)),
    h('div', { class: 'sheet-body' }, build(close)),
  );
  el.setAttribute('aria-labelledby', 'sheet-title');
  el.onclick = (e) => { if (e.target === el) close(); };
  if (!el.open) el.showModal();
}

export function toast(message, action) {
  const box = document.getElementById('toasts');
  const el = h('div', { class: 'toast' }, h('span', {}, message),
    action && h('button', { type: 'button', onclick: () => { el.remove(); action.run(); } }, action.label));
  box.append(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => el.remove(), action ? 8000 : 5000);
}

/** Runs something that may fail, disabling the button that started it meanwhile. */
export async function attempt(button, busyText, fn) {
  const label = button && [...button.childNodes];
  if (button) { button.disabled = true; if (busyText) button.replaceChildren(busyText); }
  try {
    return await fn();
  } catch (err) {
    console.warn(err);
    toast(err.message);
    return undefined;
  } finally {
    if (button) { button.disabled = false; if (busyText) button.replaceChildren(...label); }
  }
}
