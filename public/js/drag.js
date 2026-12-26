// Picking songs up and dropping them somewhere: hold and drag with a finger, or just drag with a mouse.
// app.js says what can be dragged and what each drop does. Places to drop on carry data-drop.

import { h, art } from './dom.js';

const sources = new WeakMap();
/** Makes an element draggable. `data` is { songs, title, art, qid?, playlistId?, listId? }. */
export function draggable(el, data) {
  sources.set(el, data);
  el.classList.add('can-drag');
  return el;
}

let press = null; // a finger or button is down, but nothing has been picked up yet
let drag = null;
export const dragging = () => Boolean(drag);

/**
 * `label(data, target)` says what dropping would do, or null if it can't be dropped there.
 * `tray(data, press)` returns extra places to drop, shown while dragging. `tap(data)` is a hold without moving.
 */
export function setupDrag({ label, drop, tray, tap, end }) {
  const forget = () => { clearTimeout(press?.timer); press = null; };

  function pickUp() {
    const { data } = press;
    drag = { ...press, startX: press.x, startY: press.y, armed: false, target: null };
    forget();
    document.body.classList.add('dragging-song');
    drag.el.classList.add('picked-up');
    drag.say = h('span', { class: 'ghost-says' });
    drag.ghost = h('div', { class: 'ghost', 'aria-hidden': 'true' }, art({ art: data.art, name: data.title }), h('div', {}, h('b', {}, data.title), drag.say));
    drag.tray = tray(data, drag);
    document.body.append(drag.ghost, ...(drag.tray ? [drag.tray] : []));
    if (drag.touch) navigator.vibrate?.(15);
    follow();
  }

  /** Runs on every frame, because the page can scroll under a pointer that isn't moving. */
  function follow() {
    if (!drag) return;
    const { x, y, ghost } = drag;
    ghost.style.transform = `translate(${Math.max(8, Math.min(innerWidth - ghost.offsetWidth - 8, x + (drag.touch ? -40 : 14)))}px, ${y + (drag.touch ? -84 : 14)}px)`;
    arm();
    const under = document.elementFromPoint(x, y);
    aim(drag.armed ? find(under, y) : null);
    if (drag.armed) scrollNear(under, y);
    drag.frame = requestAnimationFrame(follow);
  }

  /** Nothing can be dropped until the song has really been moved. */
  function arm() { drag.armed ||= Math.hypot(drag.x - drag.startX, drag.y - drag.startY) > 12; }

  function find(under, y) {
    const zone = under?.closest('[data-drop]');
    if (!zone) return null;
    const target = { zone, type: zone.dataset.drop, id: zone.dataset.list };
    if (zone.dataset.rows) {
      const rows = zone.querySelectorAll(zone.dataset.rows);
      let low = 0, high = rows.length; // the first row whose middle is below the pointer
      while (low < high) {
        const mid = (low + high) >> 1, box = rows[mid].getBoundingClientRect();
        if (y < box.top + box.height / 2) high = mid; else low = mid + 1;
      }
      target.index = low;
      target.before = rows[low];
      target.after = rows[low - 1];
      target.mark = rows[low] ? [rows[low], 'drop-before'] : rows.length ? [rows[rows.length - 1], 'drop-after'] : null;
    }
    target.label = label(drag.data, target);
    return target.label ? target : null;
  }

  function aim(target) {
    const old = drag.target;
    if (old?.zone !== target?.zone || old?.index !== target?.index) {
      old?.zone.classList.remove('drop-on');
      old?.mark?.[0].classList.remove(old.mark[1]);
      if (target?.mark) target.mark[0].classList.add(target.mark[1]);
      else target?.zone.classList.add('drop-on');
    }
    drag.target = target;
    drag.say.textContent = target?.label || (drag.touch ? 'Drag to a playlist or the queue' : 'Drop on a playlist or the queue');
    drag.ghost.classList.toggle('ready', Boolean(target));
  }

  function scrollNear(under, y) {
    let el = under;
    while (el && el !== document.body && !(el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    const page = !el || el === document.body;
    const box = page ? { top: 0, bottom: drag.tray?.getBoundingClientRect().top ?? innerHeight } : el.getBoundingClientRect();
    if (page) el = document.scrollingElement;
    const edge = 64, up = box.top + edge - y, down = y - (box.bottom - edge);
    if (up > 0) el.scrollTop -= Math.min(16, up / 4);
    else if (down > 0 && y < box.bottom) el.scrollTop += Math.min(16, down / 4);
  }

  function letGo(done) {
    forget();
    if (!drag) return;
    const was = drag;
    arm();
    if (done && was.armed) aim(find(document.elementFromPoint(was.x, was.y), was.y));
    const { target } = was;
    cancelAnimationFrame(was.frame);
    target?.zone.classList.remove('drop-on');
    target?.mark?.[0].classList.remove(target.mark[1]);
    was.el.classList.remove('picked-up');
    was.ghost.remove();
    was.tray?.remove();
    document.body.classList.remove('dragging-song');
    drag = null;
    // Letting go also counts as a click on whatever was picked up. Swallow it.
    const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
    addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', swallow, { capture: true }), 60);
    if (done && target) drop(was.data, target);
    else if (done && was.touch && !was.armed && !was.grip) tap(was.data);
    end();
  }

  document.addEventListener('pointerdown', (e) => {
    if (drag || !e.isPrimary || e.button) return;
    forget();
    const el = e.target.closest('.can-drag');
    const data = el && sources.get(el);
    if (!data?.songs.length || e.target.closest('input, select, .icon')) return;
    press = { el, data, x: e.clientX, y: e.clientY, touch: e.pointerType !== 'mouse', grip: Boolean(e.target.closest('.grip')) };
    if (press.touch && !press.grip) press.timer = setTimeout(pickUp, 400);
  });
  addEventListener('pointermove', (e) => {
    if (!e.isPrimary) return;
    if (drag) { drag.x = e.clientX; drag.y = e.clientY; return; }
    if (!press) return;
    const far = Math.hypot(e.clientX - press.x, e.clientY - press.y);
    if (press.touch && !press.grip) { if (far > 10) forget(); } // that's a scroll
    else if (far > 6) { pickUp(); drag.x = e.clientX; drag.y = e.clientY; }
  });
  addEventListener('pointerup', (e) => { if (e.isPrimary) { if (drag) { drag.x = e.clientX; drag.y = e.clientY; } letGo(true); } });
  addEventListener('pointercancel', () => letGo(false));
  addEventListener('blur', () => letGo(false));
  addEventListener('keydown', (e) => { if (drag && e.key === 'Escape') { e.preventDefault(); letGo(false); } }, true);
  document.addEventListener('touchmove', (e) => { if (drag && e.cancelable) e.preventDefault(); }, { passive: false }); // hold the page still
  document.addEventListener('contextmenu', (e) => { if (drag || press?.touch) e.preventDefault(); });
  document.addEventListener('dragstart', (e) => { if (e.target.closest?.('.can-drag')) e.preventDefault(); });
}
