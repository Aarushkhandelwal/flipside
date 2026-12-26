// GET /api/suggest?q=kesar&country=in -> ["kesariya", ...], Apple Music's own search hints
import { Problem, get, respond } from '../lib/respond.js';

const STORES = {
  in: 143467, us: 143441, gb: 143444, ca: 143455, au: 143460, ae: 143481, pk: 143477, bd: 143490, np: 143484, lk: 143486, de: 143443, fr: 143442,
  es: 143454, it: 143450, nl: 143452, se: 143456, br: 143503, mx: 143468, jp: 143462, kr: 143466, id: 143476, ph: 143474, my: 143473, sg: 143464,
  za: 143472, ng: 143561, ke: 143529, nz: 143461, ie: 143449,
};
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' };
const plain = (s) => s.replace(/&(?:#(\d+)|(\w+));/g, (all, code, name) => (code ? String.fromCodePoint(Number(code)) : ENTITIES[name] ?? all));

export function parseHints(xml) {
  const terms = [...xml.matchAll(/<key>term<\/key>\s*<string>([^<]*)<\/string>/g)].map((m) => plain(m[1]).trim());
  return [...new Set(terms.filter(Boolean))].slice(0, 6);
}

export const GET = respond(24 * 3600, async (q) => {
  const term = (q.get('q') || '').trim().slice(0, 80);
  if (term.length < 2) throw new Problem(400, 'bad_request', 'Type at least two letters.');
  const store = STORES[(q.get('country') || '').toLowerCase()] || STORES.us;
  const res = await get(`https://search.itunes.apple.com/WebObjects/MZSearchHints.woa/wa/hints?${new URLSearchParams({ clientApplication: 'iTunes', media: 'music', term })}`,
    { 'X-Apple-Store-Front': `${store}-2,29` });
  if (!res.ok) throw new Problem(502, 'suggest_error', 'Suggestions aren\'t available right now.');
  return parseHints(await res.text());
});
