// Understands pasted links, playlist files and the tags inside audio files.

/** Work out what a pasted link points at. Returns null for anything that isn't a known link. */
export function parseLink(text) {
  const s = text.trim();
  let m = s.match(/^spotify:(playlist|track):([A-Za-z0-9]{22})$/);
  if (m) return { service: 'spotify', kind: m[1], id: m[2] };
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  if (host === 'open.spotify.com') {
    m = url.pathname.match(/\/(playlist|track)\/([A-Za-z0-9]{22})(?:\/|$)/);
    return m ? { service: 'spotify', kind: m[1], id: m[2] } : null;
  }
  if (host === 'youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') {
    const vid = host === 'youtu.be'
      ? url.pathname.slice(1).split('/')[0]
      : url.searchParams.get('v') || url.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})/)?.[1];
    const list = url.searchParams.get('list');
    // "RD..." lists are endless mixes made for one viewer; they can't be imported.
    const realList = list && !/^(RD|WL|LL$|LM$)/.test(list) ? list : null;
    if (realList && !/^[\w-]{11}$/.test(vid || '')) return { service: 'youtube', kind: 'playlist', id: realList };
    if (/^[\w-]{11}$/.test(vid || '')) return { service: 'youtube', kind: 'video', id: vid, list: realList };
  }
  return null;
}

export function parseDelimited(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.slice(0, clean.search(/[\r\n]|$/));
  const delimiter = ['\t', ';', ','].reduce((best, d) =>
    (firstLine.split(d).length > firstLine.split(best).length ? d : best), ',');
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (quoted) {
      if (c === '"' && clean[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delimiter) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && clean[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((v) => v.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((v) => v.trim())) rows.push(row);
  return rows;
}

const COLUMNS = {
  title: ['track name', 'title', 'song', 'song name', 'track', 'name', 'track title'],
  artist: ['artist name(s)', 'artist name', 'artist', 'artists', 'artist(s)', 'artist names'],
  ms: ['track duration (ms)', 'duration (ms)', 'duration_ms', 'duration ms'],
  uri: ['track uri', 'spotify uri', 'uri', 'spotify - id', 'spotify id', 'spotify track id', 'track id', 'url', 'link'],
  art: ['album image url', 'image url', 'artwork'],
};

/** Read songs from a CSV with headings, or from plain "Artist - Song" lines. */
export function parseSongList(text) {
  const rows = parseDelimited(text);
  const heads = (rows[0] || []).map((h) => h.trim().toLowerCase());
  const col = Object.fromEntries(Object.entries(COLUMNS).map(([key, names]) =>
    [key, names.map((n) => heads.indexOf(n)).find((i) => i >= 0) ?? -1]));
  const songs = [];
  if (col.title >= 0 && heads.length > 1) {
    for (const r of rows.slice(1)) {
      const title = (r[col.title] || '').trim();
      if (!title) continue;
      const artist = (r[col.artist] || '').trim().replace(/\s*[;,]\s*/g, ', ');
      const id = (r[col.uri] || '').match(/(?:^|track[:/])([A-Za-z0-9]{22})(?:\?|$)/)?.[1];
      songs.push(makeSong(title, artist, id, Math.round((Number(r[col.ms]) || 0) / 1000), (r[col.art] || '').trim()));
    }
    return songs;
  }
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim().replace(/^\d+[.)]\s+/, '');
    if (!line) continue;
    const [a, ...rest] = line.split(/\s+[-–—]\s+/);
    songs.push(rest.length ? makeSong(rest.join(' - '), a) : makeSong(line, ''));
  }
  return songs;
}

function makeSong(title, artist, spotifyId, dur = 0, art = '') {
  return {
    id: spotifyId ? `sp:${spotifyId}` : `tx:${songKey({ title, artist })}`,
    src: 'match', title, artist, dur, art: /^https:\/\//.test(art) ? art : '',
  };
}

/** A loose identity for a song, so the same one from two places counts once. */
export function songKey({ title, artist }) {
  const simple = (s) => s.toLowerCase().normalize('NFKC').replace(/\((feat|ft|from|with)\b[^)]*\)/g, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
  return `${simple(title)}|${simple((artist || '').split(/,|&|;| x /i)[0])}`;
}

/** Title and artist from a file name such as "Artist - Song.mp3". */
export function fromFileName(name) {
  const base = name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/_/g, ' ').replace(/^\d{1,3}[\s.)-]+(?=\D)/, '').trim();
  const [a, ...rest] = base.split(/\s+[-–—]\s+/);
  return rest.length ? { artist: a, title: rest.join(' - ') } : { artist: '', title: base || name };
}

/** Minimal ID3v2.3/2.4 reader: title, artist and cover picture. */
export function readId3(buffer) {
  const b = new Uint8Array(buffer);
  if (b.length < 20 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33 || b[3] < 3 || b[3] > 4 || b[5] & 0x80) return {};
  const synchsafe = (i) => (b[i] << 21) | (b[i + 1] << 14) | (b[i + 2] << 7) | b[i + 3];
  const plain = (i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  const end = Math.min(b.length, 10 + synchsafe(6));
  const decode = (bytes, enc) =>
    new TextDecoder(['windows-1252', 'utf-16', 'utf-16be', 'utf-8'][enc] || 'utf-8').decode(bytes).replace(/\0+$/, '').replace(/\0/g, ', ').trim();
  const out = {};
  let i = 10;
  if (b[5] & 0x40) i += b[3] === 4 ? synchsafe(10) : plain(10) + 4;
  while (i + 10 < end && b[i]) {
    const id = String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
    const size = b[3] === 4 ? synchsafe(i + 4) : plain(i + 4);
    const start = i + 10;
    if (!size || start + size > b.length) break;
    const data = b.subarray(start, start + size);
    if (id === 'TIT2') out.title = decode(data.subarray(1), data[0]);
    else if (id === 'TPE1') out.artist = decode(data.subarray(1), data[0]);
    else if (id === 'APIC' && !out.picture) {
      const mimeEnd = data.indexOf(0, 1);
      const mime = decode(data.subarray(1, mimeEnd), 0);
      let p = mimeEnd + 2;
      if (data[0] === 1 || data[0] === 2) { while (p + 1 < data.length && (data[p] || data[p + 1])) p += 2; p += 2; }
      else p = data.indexOf(0, p) + 1;
      if (mimeEnd > 0 && /^image\/(jpe?g|png|webp|gif)$/i.test(mime)) out.picture = new Blob([data.slice(p)], { type: mime });
    }
    i = start + size;
  }
  return out;
}

// ---- family invitations ----
// Everything sits after the #, a part of the address that browsers never send to a server.
export const inviteLink = (base, { key, country }) => `${base}/#join?${new URLSearchParams({ k: key, c: country })}`;
/** What an invitation holds, or null if its key can't be one. */
export function readInvite(params) {
  const key = (params.get('k') || '').trim(), country = params.get('c') || '';
  return /^[\w-]{20,100}$/.test(key) ? { key, country: /^[a-z]{2}$/.test(country) ? country : '' } : null;
}
