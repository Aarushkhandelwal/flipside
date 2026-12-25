// Reads the public share page of a Spotify playlist or track.
// The page only carries the first 30 songs of a playlist; `total` says how many there really are.

const decode = (s) =>
  s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (all, e) => {
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (named[e.toLowerCase()]) return named[e.toLowerCase()];
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

export function readMeta(html, name) {
  const m = html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`));
  return m ? decode(m[1]) : '';
}

function findImage(node, depth = 0) {
  if (typeof node === 'string') return /^https:\/\/[\w.-]+\.(scdn\.co|spotifycdn\.com)\/image\//.test(node) ? node : '';
  if (!node || typeof node !== 'object' || depth > 9) return '';
  for (const value of Object.values(node)) {
    const hit = findImage(value, depth + 1);
    if (hit) return hit;
  }
  return '';
}

export function parsePlaylist(html, id) {
  const state = html.match(/<script id="initialState"[^>]*>([^<]*)<\/script>/);
  if (!state) return null;
  let entity;
  try {
    const json = JSON.parse(Buffer.from(state[1], 'base64').toString('utf8'));
    entity = json.entities?.items?.[`spotify:playlist:${id}`];
  } catch {
    return null;
  }
  if (!entity?.content?.items) return null;

  const songs = [];
  for (const item of entity.content.items) {
    const data = item.itemV3?.data;
    const uri = item.itemV3?.uri || data?.uri || data?.previewPlaybackTrait?.reportingUri || data?.typedEntity?.data?.uri || '';
    const trackId = uri.match(/^spotify:track:([A-Za-z0-9]{22})$/)?.[1];
    const title = data?.identityTrait?.name;
    if (!trackId || !title) continue; // podcasts, local files, removed songs
    songs.push({
      id: trackId,
      title,
      artist: (data.identityTrait.contributors?.items || []).map((a) => a.name).filter(Boolean).join(', '),
      dur: data.consumptionExperienceTrait?.duration?.seconds || 0,
      art: findImage(data.visualIdentityTrait) || findImage(data),
    });
  }
  return {
    name: entity.name || readMeta(html, 'og:title') || 'Spotify playlist',
    art: findImage(entity.images),
    total: entity.content.totalCount ?? songs.length,
    shown: entity.content.items.length,
    songs,
  };
}

export function parseTrack(html, id) {
  const title = readMeta(html, 'og:title');
  if (!title || readMeta(html, 'og:type') !== 'music.song') return null;
  return {
    id,
    title,
    artist: readMeta(html, 'music:musician_description') || readMeta(html, 'og:description').split(' · ')[0],
    dur: Number(readMeta(html, 'music:duration')) || 0,
    art: readMeta(html, 'og:image'),
  };
}
