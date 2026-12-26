// The play queue. Each entry keeps `order`, its place in the unshuffled list,
// so turning shuffle off puts everything back where it was.
// Songs someone queued by hand are marked `mine`. They always come right after the current song,
// ahead of the rest of the playlist, and stay when something else is played.

let counter = 0;
const entry = (song, order) => ({ qid: `${Date.now().toString(36)}-${counter++}`, song, order });

export class Queue {
  constructor(saved) {
    this.items = saved?.items || [];
    this.pos = saved?.pos ?? -1;
    this.shuffle = Boolean(saved?.shuffle);
    this.repeat = saved?.repeat || 'off'; // off | all | one
  }

  toJSON() {
    return { items: this.items, pos: this.pos, shuffle: this.shuffle, repeat: this.repeat };
  }

  get current() { return this.items[this.pos]?.song || null; }
  get upcoming() { return this.items.slice(this.pos + 1); }

  /** The hand-picked songs waiting next. */
  get mine() {
    const end = this.upcoming.findIndex((i) => !i.mine);
    return end < 0 ? this.upcoming : this.upcoming.slice(0, end);
  }

  /** Play a new list. Hand-picked songs still waiting stay next. With shuffle on and no chosen song, start anywhere. */
  start(songs, index = null, random = Math.random) {
    const mine = this.mine;
    this.#replace(songs, index, random);
    this.items.splice(this.pos + 1, 0, ...mine.filter((i) => i.song.id !== this.current?.id));
  }

  #replace(songs, index, random) {
    this.items = songs.map((song, i) => entry(song, i));
    this.pos = this.items.length ? 0 : -1;
    if (!this.items.length) return;
    const first = index ?? (this.shuffle ? Math.floor(random() * songs.length) : 0);
    if (this.shuffle) {
      const [chosen] = this.items.splice(first, 1);
      this.items = [chosen, ...shuffled(this.items, random)];
    } else {
      this.pos = first;
    }
  }

  setShuffle(on, random = Math.random) {
    if (on === this.shuffle) return;
    this.shuffle = on;
    if (this.pos < 0) return;
    const current = this.items[this.pos], mine = this.mine;
    this.items.splice(this.pos + 1, mine.length);
    if (on) {
      this.items = [...this.items.slice(0, this.pos + 1), ...shuffled(this.items.slice(this.pos + 1), random)];
    } else {
      this.items.sort((a, b) => a.order - b.order);
      this.pos = this.items.indexOf(current);
    }
    this.items.splice(this.pos + 1, 0, ...mine);
  }

  playNext(songs) { this.place(songs, 0); }
  /** After the other hand-picked songs, before the rest of the playlist. */
  add(songs) { this.place(songs, this.mine.length); }
  /** At the very end, for suggestions. */
  append(songs) { this.#insert(this.items.length, songs); }
  /** At a chosen place among the upcoming songs. */
  place(songs, toUpcoming) {
    const starting = this.pos < 0;
    const at = this.pos + 1 + Math.max(0, Math.min(this.upcoming.length, toUpcoming));
    this.#insert(at, songs);
    this.items.slice(at, at + songs.length).forEach((item) => { if (item !== this.items[this.pos]) this.#pick(item); });
    if (starting && this.pos >= 0) this.items[this.pos].mine = false;
  }

  /** A song placed by hand counts as hand-picked if only hand-picked songs come before it. */
  #pick(item) {
    const { auto, ...song } = item.song;
    item.song = song;
    item.mine = this.items.slice(this.pos + 1, this.items.indexOf(item)).every((i) => i.mine);
  }

  #insert(at, songs) {
    const before = this.items[at - 1]?.order ?? -1;
    const later = this.items.map((i) => i.order).filter((o) => o > before);
    const after = later.length ? Math.min(...later) : before + songs.length + 1;
    const step = (after - before) / (songs.length + 1);
    this.items.splice(at, 0, ...songs.map((song, i) => entry(song, before + step * (i + 1))));
    if (this.pos < 0 && this.items.length) this.pos = 0;
  }

  remove(qid) {
    const i = this.items.findIndex((item) => item.qid === qid);
    if (i < 0 || i === this.pos) return;
    this.items.splice(i, 1);
    if (i < this.pos) this.pos--;
  }

  /** Move an upcoming song to a new place among the upcoming songs. */
  move(qid, toUpcoming) {
    const from = this.items.findIndex((item) => item.qid === qid);
    if (from <= this.pos) return;
    const [item] = this.items.splice(from, 1);
    const to = Math.max(this.pos + 1, Math.min(this.items.length, this.pos + 1 + toUpcoming));
    this.items.splice(to, 0, item);
    this.#pick(item);
    if (!this.shuffle) this.items.forEach((it, i) => { it.order = i; });
  }

  /** Lets `sort` rearrange the suggested songs waiting at the end. Songs someone picked stay put. */
  resuggest(sort) {
    let from = this.items.length;
    while (from > this.pos + 1 && this.items[from - 1].song.auto) from--;
    const tail = this.items.slice(from);
    if (tail.length < 2) return false;
    const orders = tail.map((i) => i.order).sort((a, b) => a - b);
    const place = new Map(sort(tail.map((i) => i.song)).map((s, i) => [s, i]));
    tail.sort((a, b) => place.get(a.song) - place.get(b.song)).forEach((item, i) => { item.order = orders[i]; });
    this.items.splice(from, tail.length, ...tail);
    return true;
  }

  clearUpcoming() { this.items.length = this.pos + 1; }

  jump(qid) {
    const i = this.items.findIndex((item) => item.qid === qid);
    if (i < 0) return this.current;
    // Hand-picked songs that would be skipped over wait until after this one.
    const [skipped, passed] = [true, false].map((m) => this.items.slice(this.pos + 1, i).filter((x) => Boolean(x.mine) === m));
    const item = this.items[i];
    this.items.splice(this.pos + 1, i - this.pos, ...passed, item, ...skipped);
    this.pos += passed.length + 1;
    item.mine = false;
    if (!this.shuffle) this.items.forEach((it, n) => { it.order = n; });
    return this.current;
  }

  /** Step forward. `ended` means the song finished by itself. Returns null at the end. */
  next(ended = false) {
    if (ended && this.repeat === 'one') return this.current;
    if (this.pos + 1 < this.items.length) this.pos++;
    else if (this.repeat !== 'off' && this.items.length) this.pos = 0;
    else return null;
    this.items[this.pos].mine = false;
    return this.current;
  }

  previous() {
    if (this.pos > 0) this.pos--;
    return this.current;
  }
}

export function shuffled(list, random = Math.random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
