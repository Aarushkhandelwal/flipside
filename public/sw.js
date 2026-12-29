// Keeps the app itself available offline. Music and searches always go to the network.
const CACHE = 'flipside-11';
const SHELL = ['/', '/style.css', '/manifest.webmanifest', '/icons/icon.svg', '/icons/liked.svg',
  ...['app', 'dom', 'store', 'sources', 'player', 'youtube', 'embed', 'queue', 'parse', 'match', 'suggest', 'lyrics', 'sound', 'sound-worker', 'taste', 'discover', 'stats', 'charts', 'lists', 'drag', 'sing', 'karaoke', 'qr'].map((n) => `/js/${n}.js`)];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(async () => (await caches.match(e.request)) || (e.request.mode === 'navigate' ? caches.match('/') : Response.error())),
  );
});
