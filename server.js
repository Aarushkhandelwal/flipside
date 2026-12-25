import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parsePlaylist, parseTrack } from './spotify.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const PORT = Number(process.env.PORT) || 3000;
const SERVER_KEY = (process.env.YOUTUBE_API_KEY || '').trim();

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
};

const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin', // YouTube's player refuses to run without a referrer
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' https://www.youtube.com",
    'frame-src https://www.youtube.com',
    "img-src 'self' https: data: blob:",
    "media-src 'self' https: blob:",
    "connect-src 'self' https://itunes.apple.com https://api.audius.co",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    'font-src https://fonts.gstatic.com',
    "object-src 'none'", "base-uri 'none'", "frame-ancestors 'self'",
  ].join('; '),
};

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// ---- small in-memory cache, so repeat lookups are quick and don't use up quota ----
const cache = new Map();
async function cached(key, seconds, load) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = await load();
  if (cache.size >= 1000) cache.delete(cache.keys().next().value);
  cache.set(key, { value, until: Date.now() + seconds * 1000 });
  return value;
}

// ---- a gentle limit per visitor, in case the site is put online ----
const visits = new Map();
function checkRate(req) {
  // Hosting services sit in front of the app and pass the visitor's address along.
  const forwarded = process.env.TRUST_PROXY ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
  const ip = forwarded || req.socket.remoteAddress || '?';
  const minute = Math.floor(Date.now() / 60000);
  const seen = visits.get(ip);
  if (!seen || seen.minute !== minute) {
    if (visits.size > 5000) visits.clear();
    visits.set(ip, { minute, count: 1 });
  } else if (++seen.count > 240) {
    throw new ApiError(429, 'slow_down', 'Too many requests. Wait a minute and try again.');
  }
}

async function get(url) {
  try {
    return await fetch(url, {
      headers: { 'User-Agent': 'FlipsidePlayer/1.0', 'Accept-Language': 'en' },
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new ApiError(502, 'offline', `Couldn't reach ${new URL(url).hostname}. Check the internet connection.`);
  }
}

// ---- Spotify ----
async function spotifyPage(kind, id) {
  const res = await get(`https://open.spotify.com/${kind}/${id}`);
  if (res.status === 404) {
    throw new ApiError(404, 'not_found', kind === 'playlist'
      ? 'Spotify can\'t find that playlist. If it\'s private, make it public in Spotify and try again.'
      : 'Spotify can\'t find that song.');
  }
  if (!res.ok) throw new ApiError(502, 'spotify_error', `Spotify answered with error ${res.status}. Try again in a few minutes.`);
  return res.text();
}

function spotifyPlaylist(id) {
  return cached(`sp:${id}`, 60, async () => {
    const list = parsePlaylist(await spotifyPage('playlist', id), id);
    if (!list) throw new ApiError(502, 'spotify_changed', 'Couldn\'t read that playlist page. Import it as a CSV file instead.');
    return list;
  });
}

function spotifyTrack(id) {
  return cached(`st:${id}`, 86400, async () => {
    const song = parseTrack(await spotifyPage('track', id), id);
    if (!song) throw new ApiError(502, 'spotify_changed', 'Couldn\'t read that song\'s page.');
    return song;
  });
}

// ---- YouTube ----
async function youtube(endpoint, params, key) {
  if (!key) throw new ApiError(400, 'no_key', 'Add a YouTube key in Settings first.');
  const res = await get(`https://www.googleapis.com/youtube/v3/${endpoint}?${new URLSearchParams({ ...params, key })}`);
  const body = await res.json().catch(() => ({}));
  if (res.ok) return body;
  const reason = body.error?.errors?.[0]?.reason || '';
  const message = body.error?.message || '';
  if (/quota|rateLimit/i.test(reason)) {
    throw new ApiError(429, 'quota', 'Today\'s free YouTube searches are used up. They reset at midnight Pacific Time. Songs already matched still play.');
  }
  if (/accessNotConfigured/i.test(reason)) {
    throw new ApiError(403, 'bad_key', 'This key works, but "YouTube Data API v3" isn\'t turned on for it yet.');
  }
  if (/API key|keyInvalid|referer|ip address/i.test(message + reason)) {
    throw new ApiError(403, 'bad_key', 'YouTube rejected this key. Check it in Settings.');
  }
  if (res.status === 404) throw new ApiError(404, 'not_found', 'YouTube can\'t find that. If the playlist is private, set it to Unlisted or Public.');
  throw new ApiError(502, 'youtube_error', 'YouTube had a problem. Try again in a minute.');
}

const seconds = (iso = '') => {
  const m = iso.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0;
};

async function videoDetails(ids, key) {
  const out = [];
  for (let i = 0; i < ids.length; i += 50) {
    const body = await youtube('videos', { part: 'snippet,contentDetails,status', id: ids.slice(i, i + 50).join(','), maxResults: 50 }, key);
    for (const v of body.items || []) {
      if (v.status?.embeddable === false) continue;
      out.push({
        vid: v.id,
        title: v.snippet.title,
        channel: v.snippet.channelTitle || '',
        art: v.snippet.thumbnails?.medium?.url || `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`,
        dur: seconds(v.contentDetails?.duration),
      });
    }
  }
  return out;
}

function youtubeSearch(q, key) {
  return cached(`ys:${q.toLowerCase()}`, 7 * 86400, async () => {
    const body = await youtube('search', { part: 'id', q, type: 'video', videoEmbeddable: 'true', maxResults: 12 }, key);
    return videoDetails((body.items || []).map((i) => i.id.videoId).filter(Boolean), key);
  });
}

function youtubePlaylist(id, key) {
  return cached(`yp:${id}`, 60, async () => {
    const head = await youtube('playlists', { part: 'snippet,contentDetails', id }, key);
    const info = head.items?.[0];
    if (!info) throw new ApiError(404, 'not_found', 'YouTube can\'t find that playlist. If it\'s private, set it to Unlisted or Public.');
    const ids = [];
    let pageToken = '';
    do {
      const page = await youtube('playlistItems', { part: 'contentDetails', playlistId: id, maxResults: 50, ...(pageToken && { pageToken }) }, key);
      ids.push(...(page.items || []).map((i) => i.contentDetails.videoId));
      pageToken = page.nextPageToken || '';
    } while (pageToken && ids.length < 2000);
    const songs = await videoDetails([...new Set(ids)], key);
    return { name: info.snippet.title, art: info.snippet.thumbnails?.medium?.url || '', total: info.contentDetails.itemCount, shown: ids.length, songs };
  });
}

function youtubeVideo(id) { // works without a key
  return cached(`yo:${id}`, 86400, async () => {
    const res = await get(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`);
    if (res.status === 401 || res.status === 403) throw new ApiError(403, 'no_embed', 'The owner of that video doesn\'t allow it to play on other sites.');
    if (!res.ok) throw new ApiError(404, 'not_found', 'YouTube can\'t find that video. It may be private or deleted.');
    const v = await res.json();
    return { vid: id, title: v.title, channel: v.author_name, art: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`, dur: 0 };
  });
}

// ---- recommendations ----
function relatedArtists(name) {
  return cached(`rel:${name.toLowerCase()}`, 7 * 86400, async () => {
    const found = await (await get(`https://api.deezer.com/search/artist?${new URLSearchParams({ q: name, limit: 10 })}`)).json();
    // Several artists can share a name, so prefer the exact name with the most fans.
    const exact = (a) => a.name.toLowerCase() === name.toLowerCase();
    const candidates = (found.data || []).filter((a, i) => exact(a) || i === 0)
      .sort((a, b) => exact(b) - exact(a) || (b.nb_fan || 0) - (a.nb_fan || 0)).slice(0, 2);
    for (const artist of candidates) {
      const related = await (await get(`https://api.deezer.com/artist/${artist.id}/related?limit=12`)).json();
      if (related.data?.length) return related.data.map((a) => a.name);
    }
    return [];
  });
}

function chart(country) {
  return cached(`chart:${country}`, 6 * 3600, async () => {
    const res = await get(`https://rss.marketingtools.apple.com/api/v2/${country}/music/most-played/25/songs.json`);
    if (!res.ok) throw new ApiError(502, 'chart_error', 'The chart isn\'t available right now.');
    const body = await res.json();
    return (body.feed?.results || []).map((s) => ({ id: s.id, title: s.name, artist: s.artistName, art: s.artworkUrl100, dur: 0 }));
  });
}

// ---- routes ----
const need = (value, pattern, what) => {
  if (!pattern.test(value || '')) throw new ApiError(400, 'bad_request', `That ${what} doesn't look right.`);
  return value;
};

async function api(url, req) {
  const q = url.searchParams;
  const key = String(req.headers['x-youtube-key'] || '').trim() || SERVER_KEY;
  switch (url.pathname) {
    case '/api/status': return { youtubeKey: Boolean(SERVER_KEY) };
    case '/api/spotify/playlist': return spotifyPlaylist(need(q.get('id'), /^[A-Za-z0-9]{22}$/, 'Spotify playlist link'));
    case '/api/spotify/track': return spotifyTrack(need(q.get('id'), /^[A-Za-z0-9]{22}$/, 'Spotify song link'));
    case '/api/youtube/search': return youtubeSearch(need((q.get('q') || '').trim().slice(0, 150), /\S/, 'search'), key);
    case '/api/youtube/playlist': return youtubePlaylist(need(q.get('id'), /^[\w-]{10,64}$/, 'YouTube playlist link'), key);
    case '/api/youtube/video': return youtubeVideo(need(q.get('id'), /^[\w-]{11}$/, 'YouTube link'));
    case '/api/youtube/check':
      await youtube('videos', { part: 'id', id: 'dQw4w9WgXcQ' }, key);
      return { ok: true };
    case '/api/related': return relatedArtists(need((q.get('artist') || '').trim().slice(0, 100), /\S/, 'artist'));
    case '/api/chart': return chart(need((q.get('country') || '').toLowerCase(), /^[a-z]{2}$/, 'country'));
    default: throw new ApiError(404, 'not_found', 'No such page.');
  }
}

export const server = http.createServer(async (req, res) => {
  const send = (status, type, body, extra = {}) => {
    res.writeHead(status, { ...HEADERS, 'Content-Type': type, ...extra });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  const json = (status, body) => send(status, 'application/json', JSON.stringify(body), { 'Cache-Control': 'no-store' });

  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    return json(400, { error: 'bad_request', message: 'Bad address.' });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return json(405, { error: 'method', message: 'Not allowed.' });

  if (url.pathname.startsWith('/api/')) {
    try {
      checkRate(req);
      return json(200, await api(url, req));
    } catch (err) {
      if (err instanceof ApiError) return json(err.status, { error: err.code, message: err.message });
      console.error(err);
      return json(500, { error: 'server', message: 'Something broke on the server. Try again.' });
    }
  }

  try {
    const name = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.join(PUBLIC, path.normalize(name));
    if (!file.startsWith(PUBLIC + path.sep)) throw new Error('outside');
    const body = await readFile(file);
    send(200, TYPES[path.extname(file)] || 'application/octet-stream', body, { 'Cache-Control': 'no-cache' });
  } catch {
    send(404, 'text/plain; charset=utf-8', 'Not found');
  }
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.on('error', (err) => {
    console.error(err.code === 'EADDRINUSE'
      ? `Port ${PORT} is already in use. Flipside may already be running: open http://localhost:${PORT}`
      : err.message);
    process.exit(1);
  });
  server.listen(PORT, () => {
    console.log(`\nFlipside is running.\n  On this computer:  http://localhost:${PORT}`);
    for (const nets of Object.values(os.networkInterfaces())) {
      for (const net of nets || []) {
        if (net.family === 'IPv4' && !net.internal && !net.address.startsWith('169.254.')) {
          console.log(`  On your phone:     http://${net.address}:${PORT}   (same Wi-Fi)`);
        }
      }
    }
    console.log('\nPress Ctrl+C to stop.\n');
  });
}
