// Offline support: caches the whole app on first visit. Bump VERSION when files change.
const VERSION = 'lp-inventory-v1.0.0-flat';
const FILES = [
  './', './index.html', './manifest.webmanifest', './app.css',
  './app.js', './model.js', './db.js', './util.js', './barcode.js', './camera.js',
  './importer.js', './report.js', './pdf.js', './xlsx.js', './zip.js', './csv.js',
  './icon-192.png', './icon-512.png', './icon-512-maskable.png', './apple-touch-icon.png',
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // online barcode lookups go straight to the network
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok && url.pathname.startsWith(new URL('./', self.location).pathname)) cache.put(req, res.clone());
      return res;
    } catch (err) {
      if (req.mode === 'navigate') return (await cache.match('./index.html')) || Response.error();
      throw err;
    }
  })());
});
