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

const server = http.createServer(async (req, res) => {
  const send = (status, headers, body) => { res.writeHead(status, { ...HEADERS, ...headers }); res.end(req.method === 'HEAD' ? undefined : body); };
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, {}, 'Not allowed');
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
  for (const net of Object.values(os.networkInterfaces()).flat()) {
    if (net.family === 'IPv4' && !net.internal && !net.address.startsWith('169.254.')) console.log(`  On your phone:     http://${net.address}:${PORT}   (same Wi-Fi)`);
  }
  console.log('\nNote: YouTube blocks many music videos at the phone address above, because it is only numbers.\nPut the site online (see README) for full use on a phone.');
  console.log('\nPress Ctrl+C to stop.\n');
});
