// GET /api/related?artist=... -> names of similar artists, from Deezer
import { Problem, get, respond } from '../lib/respond.js';

export const GET = respond(7 * 86400, async (q) => {
  const name = (q.get('artist') || '').trim().slice(0, 100);
  if (!name) throw new Problem(400, 'bad_request', 'Which artist?');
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
