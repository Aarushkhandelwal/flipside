// GET /api/spotify?kind=playlist|track&id=...
import { parsePlaylist, parseTrack } from '../lib/spotify.js';
import { Problem, get, respond } from '../lib/respond.js';

export const GET = respond(60, async (q) => {
  const kind = q.get('kind'), id = q.get('id') || '';
  if (!['playlist', 'track'].includes(kind) || !/^[A-Za-z0-9]{22}$/.test(id)) throw new Problem(400, 'bad_request', 'That Spotify link doesn\'t look right.');
  const res = await get(`https://open.spotify.com/${kind}/${id}`);
  if (res.status === 404) {
    throw new Problem(404, 'not_found', kind === 'playlist'
      ? 'Spotify can\'t find that playlist. If it\'s private, make it public in Spotify and try again.'
      : 'Spotify can\'t find that song.');
  }
  if (!res.ok) throw new Problem(502, 'spotify_error', `Spotify answered with error ${res.status}. Try again in a few minutes, or import the playlist as a CSV file.`);
  const found = (kind === 'playlist' ? parsePlaylist : parseTrack)(await res.text(), id);
  if (!found) throw new Problem(502, 'spotify_changed', kind === 'playlist' ? 'Couldn\'t read that playlist page. Import it as a CSV file instead.' : 'Couldn\'t read that song\'s page.');
  return found;
});
