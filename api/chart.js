// GET /api/chart?country=in -> the most played songs on Apple Music there
import { Problem, get, respond } from '../lib/respond.js';

export const GET = respond(6 * 3600, async (q) => {
  const country = (q.get('country') || '').toLowerCase();
  if (!/^[a-z]{2}$/.test(country)) throw new Problem(400, 'bad_request', 'Which country?');
  const res = await get(`https://rss.marketingtools.apple.com/api/v2/${country}/music/most-played/25/songs.json`);
  if (!res.ok) throw new Problem(502, 'chart_error', 'The chart isn\'t available right now.');
  const body = await res.json();
  return (body.feed?.results || []).map((s) => ({ id: s.id, title: s.name, artist: s.artistName, art: s.artworkUrl100, dur: 0 }));
});
