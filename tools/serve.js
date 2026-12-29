// Runs the site on this computer for trying things out. Online, the host serves /public
// and runs the files in /api; this does the same with the same files and headers.
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
};
const config = JSON.parse(await readFile(path.join(ROOT, 'vercel.json'), 'utf8'));
const HEADERS = Object.fromEntries(config.headers[0].headers.map((h) => [h.key, h.value]));
const API = {};
for (const name of ['spotify', 'related', 'chart', 'suggest']) API[`/api/${name}`] = (await import(`../api/${name}.js`)).GET;

/** This computer's own address and name on the Wi-Fi, for the family QR code. The name matters: YouTube blocks many videos at number-only addresses. */
function where() {
  const nets = Object.values(os.networkInterfaces()).flat().filter((n) => n.family === 'IPv4' && !n.internal && !n.address.startsWith('169.254.'));
  return { name: `http://${os.hostname().toLowerCase().replace(/\.local$/, '')}.local:${PORT}`, numbers: nets.map((n) => `http://${n.address}:${PORT}`) };
}
const isThisComputer = (req) => /^(::1|(::ffff:)?127\.)/.test(req.socket.remoteAddress || '');

const server = http.createServer(async (req, res) => {
  const send = (status, headers, body) => { res.writeHead(status, { ...HEADERS, ...headers }); res.end(req.method === 'HEAD' ? undefined : body); };
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, {}, 'Not allowed');
    if (url.pathname === '/api/where' && isThisComputer(req)) return send(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, JSON.stringify(where()));
    if (API[url.pathname]) {
      const answer = await API[url.pathname](new Request(url));
      return send(answer.status, Object.fromEntries(answer.headers), await answer.text());
    }
    const file = path.join(PUBLIC, path.normalize(decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
    if (!file.startsWith(PUBLIC + path.sep)) throw new Error('outside');
    const body = await readFile(file);
    send(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }, body);
  } catch {
    send(404, { 'Content-Type': 'text/plain' }, 'Not found');
  }
});
server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Flipside may already be running: open http://localhost:${PORT}` : err.message);
  process.exit(1);
});
server.listen(PORT, () => {
  console.log(`\nFlipside is running.\n  On this computer:  http://localhost:${PORT}`);
  const { name, numbers } = where();
  if (numbers.length) {
    console.log(`  On your phone:     ${name}   (same Wi-Fi)`);
    console.log(`  If that won't open: ${numbers.join(' or ')}   (YouTube blocks many music videos at number addresses)`);
    console.log('\nTo set up a phone without typing a key, open Settings on this computer and show the family code.');
  }
  console.log('\nPress Ctrl+C to stop.\n');
});
