// Turns a chart into playlists. Pure logic: lists.js fetches the charts and keeps them.
// `facts` holds what a chart says about each song id: { out: release date, xmas, genres }

const DAY = 86400e3;

/** How far each song moved since the chart before: a number of places, or 'new'. Empty when there is nothing to compare. */
export function movesOf(ids, before) {
  if (!before?.length) return {};
  const old = new Map(before.map((id, i) => [id, i]));
  return Object.fromEntries(ids.map((id, i) => [id, old.has(id) ? old.get(id) - i : 'new']));
}

/** New songs that are doing well: recent releases on the chart, helped by being very new or climbing. */
export function trendingOf(songs, facts, moves = {}, { limit = 50, now = Date.now() } = {}) {
  const age = (s) => (now - new Date(facts[s.id]?.out || 0)) / DAY;
  const ranked = songs.map((song, i) => {
    const move = moves[song.id], days = age(song);
    const push = move === 'new' ? 1.3 : move > 0 ? 1 + Math.min(move, 20) / 20 : 1;
    return { song, days, worth: (push * (days < 30 ? 1.6 : days < 60 ? 1.3 : 1)) / (i + 8) };
  }).filter((x) => !facts[x.song.id]?.xmas);
  const within = (days) => ranked.filter((x) => x.days <= days);
  const pick = [120, 240, 400].map(within).find((list) => list.length >= 20) || within(400);
  return pick.sort((a, b) => b.worth - a.worth).slice(0, limit).map((x) => x.song);
}

/** One list for each kind of music with enough songs on the chart, biggest first. */
export function genresOf(songs, facts, least = 10) {
  const groups = new Map();
  for (const s of songs) {
    if (facts[s.id]?.xmas) continue;
    for (const genre of facts[s.id]?.genres || []) groups.set(genre, [...(groups.get(genre) || []), s]);
  }
  return [...groups].filter(([, list]) => list.length >= least).sort((a, b) => b[1].length - a[1].length);
}

/** Splits favourite artists into groups that belong together. `related` maps an artist to similar ones. */
export function groupArtists(top, related, count = 3) {
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const taken = new Set(), groups = [];
  for (const lead of top) {
    if (groups.length === count) break;
    if (taken.has(lead.toLowerCase())) continue;
    const near = related.get(lead) || [];
    const mine = top.filter((a) => !same(a, lead) && !taken.has(a.toLowerCase()) && near.some((n) => same(n, a))).slice(0, 2);
    [lead, ...mine].forEach((a) => taken.add(a.toLowerCase()));
    groups.push({ lead, mine, near: near.filter((n) => !top.some((t) => same(t, n))) });
  }
  return groups;
}
