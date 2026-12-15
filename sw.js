// Меняйте номер версии (v1 → v2 → v3...) при каждом значимом деплое —
// это заставит service worker сам обновить кэш у всех пользователей,
// без их участия. Старые версии кэша удаляются автоматически (см. ниже).
const CACHE_NAME = 'nassr-journals-v122026_24';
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
  if(event.request.method!=='GET'||new URL(event.request.url).origin!==self.location.origin)return;
  // Обновления документов и скриптов получаем из сети; офлайн — из локального кеша.
  if(event.request.mode==='navigate'||/\.(?:js|css|html)$/.test(new URL(event.request.url).pathname)){
    event.respondWith(fetch(event.request).then(response=>{
      if(response.ok){const copy=response.clone();caches.open(CACHE_NAME).then(cache=>cache.put(event.request,copy));}
      return response;
    }).catch(()=>caches.match(event.request)));
    return;
  }
  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request))
  );
});
