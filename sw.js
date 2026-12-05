const LEGACY_CACHE_PREFIX = 'calendar-viewer-';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(retireWorker());
});

async function retireWorker() {
  // Stop the old worker from intercepting requests before clearing its caches.
  await self.clients.claim();

  const names = await caches.keys();
  await Promise.all(
    names.filter((name) => name.startsWith(LEGACY_CACHE_PREFIX)).map((name) => caches.delete(name))
  );

  await self.registration.unregister();
}
