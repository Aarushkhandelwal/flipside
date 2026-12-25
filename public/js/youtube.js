// Talks to YouTube straight from the browser. The listener's key goes only to Google.

const problem = (code, message) => Object.assign(new Error(message), { code });
const remembered = new Map();

async function ask(endpoint, params, key) {
  if (!key) throw problem('no_key', 'Add a YouTube key in Settings first.');
  let res;
  try {
    res = await fetch(`https://www.googleapis.com/youtube/v3/${endpoint}?${new URLSearchParams({ ...params, key })}`);
  } catch {
    throw problem('offline', 'Can\'t reach YouTube. Check your internet and try again.');
  }
  const body = await res.json().catch(() => ({}));
  if (res.ok) return body;
  const reason = body.error?.errors?.[0]?.reason || '';
  const message = body.error?.message || '';
  if (/quota|rateLimit/i.test(reason)) {
    throw problem('quota', 'Today\'s free YouTube searches are used up. They reset at midnight Pacific Time. Songs already matched still play.');
  }
  if (/accessNotConfigured/i.test(reason)) throw problem('bad_key', 'This key works, but "YouTube Data API v3" isn\'t turned on for it yet.');
  if (/API key|keyInvalid|referer|ip address/i.test(message + reason)) throw problem('bad_key', 'YouTube rejected this key. Check it in Settings.');
  if (res.status === 404) throw problem('not_found', 'YouTube can\'t find that. If the playlist is private, set it to Unlisted or Public.');
  throw problem('youtube_error', 'YouTube had a problem. Try again in a minute.');
}

const seconds = (iso = '') => {
  const m = iso.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0;
};

async function details(ids, key) {
  const pages = [];
  for (let i = 0; i < ids.length; i += 50) pages.push(ids.slice(i, i + 50));
  const answers = await Promise.all(pages.map((page) => ask('videos', { part: 'snippet,contentDetails,status', id: page.join(','), maxResults: 50 }, key)));
  return answers.flatMap((a) => a.items || []).filter((v) => v.status?.embeddable !== false).map((v) => ({
    vid: v.id,
    title: v.snippet.title,
    channel: v.snippet.channelTitle || '',
    art: v.snippet.thumbnails?.medium?.url || `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`,
    dur: seconds(v.contentDetails?.duration),
  }));
}

export const checkKey = (key) => ask('videos', { part: 'id', id: 'dQw4w9WgXcQ' }, key);

/** Searches are limited to about 100 a day, so the same one is never sent twice in a visit. */
export async function search(q, key) {
  const name = q.trim().toLowerCase();
  if (!remembered.has(name)) {
    const body = await ask('search', { part: 'id', q, type: 'video', videoEmbeddable: 'true', maxResults: 12 }, key);
    remembered.set(name, await details((body.items || []).map((i) => i.id.videoId).filter(Boolean), key));
  }
  return remembered.get(name);
}

export async function playlist(id, key) {
  if (!key) return playlistWithoutKey(id);
  const head = await ask('playlists', { part: 'snippet,contentDetails', id }, key);
  const info = head.items?.[0];
  if (!info) throw problem('not_found', 'YouTube can\'t find that playlist. If it\'s private, set it to Unlisted or Public.');
  const ids = [];
  let pageToken = '';
  do {
    const page = await ask('playlistItems', { part: 'contentDetails', playlistId: id, maxResults: 50, ...(pageToken && { pageToken }) }, key);
    ids.push(...(page.items || []).map((i) => i.contentDetails.videoId));
    pageToken = page.nextPageToken || '';
  } while (pageToken && ids.length < 2000);
  return {
    name: info.snippet.title, art: info.snippet.thumbnails?.medium?.url || '', total: info.contentDetails.itemCount, shown: ids.length,
    songs: await details([...new Set(ids)], key),
  };
}

/** Slower and capped at 200 videos, but needs no setup. */
async function playlistWithoutKey(id) {
  const { playlistIds } = await import('./embed.js');
  const [ids, info] = await Promise.all([
    playlistIds(id),
    fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/playlist?list=${id}`)}`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
  ]);
  if (!ids.length) throw problem('not_found', 'YouTube can\'t open that playlist. If it\'s private, set it to Unlisted or Public.');
  const unique = [...new Set(ids)];
  const songs = new Array(unique.length);
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < unique.length) {
      const i = next++;
      songs[i] = await video(unique[i]).catch(() => null);
    }
  }));
  return { name: info.title || 'YouTube playlist', art: info.thumbnail_url || '', total: ids.length, shown: ids.length, songs: songs.filter(Boolean) };
}

/** One video's name. Works without a key. */
export async function video(id) {
  let res;
  try {
    res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`);
  } catch {
    // YouTube's error answers can't be read from another site, so this is either offline or a missing video.
    throw navigator.onLine === false
      ? problem('offline', 'Can\'t reach YouTube. Check your internet and try again.')
      : problem('not_found', 'YouTube can\'t find that video. It may be private or deleted.');
  }
  if (res.status === 401 || res.status === 403) throw problem('no_embed', 'The owner of that video doesn\'t allow it to play on other sites.');
  if (!res.ok) throw problem('not_found', 'YouTube can\'t find that video. It may be private or deleted.');
  const v = await res.json();
  return { vid: id, title: v.title, channel: v.author_name, art: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`, dur: 0 };
}
