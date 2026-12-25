// Picks the YouTube video that is most likely the song the user asked for.

const words = (s) => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
const VARIANTS = ['live', 'cover', 'karaoke', 'instrumental', 'slowed', 'reverb', 'sped', 'nightcore', '8d', 'remix', 'lofi', 'mashup',
  'reaction', 'teaser', 'trailer', 'tutorial', 'lesson', 'loop', 'hour', 'hours', 'shorts', 'status', 'jukebox', 'acoustic', 'unplugged', 'remake'];

export function searchText(song) {
  return `${song.artist ? song.artist.split(/\s*,\s*/).slice(0, 2).join(' ') : ''} ${song.title}`.trim();
}

export function score(song, video) {
  const want = new Set(words(song.title));
  const have = new Set([...words(video.title), ...words(video.channel)]);
  let points = [...want].filter((w) => have.has(w)).length / Math.max(1, want.size) * 50;
  const artist = words((song.artist || '').split(',')[0]);
  if (artist.length) points += artist.filter((w) => have.has(w)).length / artist.length * 25;
  for (const v of VARIANTS) {
    if (have.has(v) && !want.has(v)) points -= 18;
    if (want.has(v) && !have.has(v)) points -= 18;
  }
  if (/ - Topic$/.test(video.channel)) points += 10;
  if (/official|vevo/i.test(`${video.title} ${video.channel}`)) points += 6;
  if (song.dur && video.dur) {
    const off = Math.abs(song.dur - video.dur);
    points += off <= 4 ? 18 : off <= 15 ? 10 : off <= 45 ? 0 : -Math.min(40, off / 6);
  }
  return points;
}

/** Best first. YouTube's own ranking breaks ties. */
export function rank(song, videos) {
  return videos
    .map((v, i) => ({ v, s: score(song, v) - i * 0.8 }))
    .sort((a, b) => b.s - a.s)
    .map(({ v }) => v);
}
