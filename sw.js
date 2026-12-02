const CACHE_NAME = 'calendar-viewer-v2';
const SHELL_FILES = [
  './',
  './index.html',
  './style.css',
  './main.js',
  './favicon.png',
  './manifest.webmanifest',
  './data/manifest.json',
  './data/calendars.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(async (cache) => {
        await cache.addAll(SHELL_FILES.map((file) => new URL(file, self.registration.scope)));

        const indexUrl = new URL('./data/calendars.json', self.registration.scope);
        const response = await cache.match(indexUrl);
        const calendars = await response.json();
        const snapshots = calendars
          .filter((calendar) => /^calendar-\d+\.json$/.test(calendar.sourcePath))
          .map((calendar) => new URL(`./data/${calendar.sourcePath}`, self.registration.scope));

        await cache.addAll(snapshots);
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((cacheNames) => Promise.all(
        cacheNames
          .filter((cacheName) => cacheName.startsWith('calendar-viewer-') && cacheName !== CACHE_NAME)
          .map((cacheName) => caches.delete(cacheName))
      ))
      .then(() => self.clients.claim())
  );
});

function cacheKey(request) {
  const url = new URL(request.url);
  url.search = '';
  return new Request(url, { method: 'GET' });
}

function shouldCache(request, scopeUrl) {
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== scopeUrl.origin) return false;

  const path = url.pathname.slice(scopeUrl.pathname.length);
  return path === '' || path === 'index.html' || path === 'style.css' ||
    path === 'main.js' || path === 'favicon.png' || path === 'manifest.webmanifest' ||
    path.startsWith('data/');
}

self.addEventListener('fetch', (event) => {
  const scopeUrl = new URL(self.registration.scope);
  if (!shouldCache(event.request, scopeUrl)) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (!response.ok || response.type === 'opaque') return response;

        return caches.open(CACHE_NAME)
          .then((cache) => cache.put(cacheKey(event.request), response.clone()))
          .then(() => response);
      })
      .catch(async () => {
        const cached = await caches.match(cacheKey(event.request));
        if (cached) return cached;
        if (event.request.mode === 'navigate') {
          const indexUrl = new URL('./index.html', scopeUrl);
          const offlinePage = await caches.match(indexUrl);
          if (offlinePage) return offlinePage;
        }
        return Response.error();
      })
  );
});
