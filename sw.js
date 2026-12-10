// Меняйте номер версии (v1 → v2 → v3...) при каждом значимом деплое —
// это заставит service worker сам обновить кэш у всех пользователей,
// без их участия. Старые версии кэша удаляются автоматически (см. ниже).
const CACHE_NAME = 'nassr-journals-v122026_22';
const CORE_ASSETS = [
  './',
  './index.html',
  './journal-catalog.js',
  './logo.svg',
  './temperature.html',
  './cleaning.html',
  './cleaning03.html',
  './cleaning04.html',
  './incoming.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(CORE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  // Static files: cache first, then network.
  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request))
  );
});
