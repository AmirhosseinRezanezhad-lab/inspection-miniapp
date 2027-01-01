const cacheName = 'inspection-v8';
const shell = ['./', './index.html', './app.mjs', './codec.mjs', './github.mjs', './device.mjs', './mobile-model.mjs', './inspection-csv.mjs', './jsqr.js', './styles.css'];
const assets = new Set(shell.map(path => new URL(path, self.location.href).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith('inspection-') && key !== cacheName).map(key => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const target = new URL(event.request.url);
  target.hash = '';
  if (event.request.method !== 'GET' || !assets.has(target.href)) return;
  event.respondWith(fetch(event.request).then(async response => {
    if (response.ok) await (await caches.open(cacheName)).put(target.href, response.clone());
    return response;
  }).catch(() => caches.match(target.href)));
});
