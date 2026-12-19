/* Replaced by the build with every app asset, including WASM and worker modules. */
const CACHE_PREFIX = `sqrctl-app:${self.registration.scope}:`;
const CACHE_NAME = `${CACHE_PREFIX}44d8bd98053a027b4f78`;
const ASSETS = new Set(["assets/index-BYCdYmDq.css","assets/index-C4zLFJ47.js","assets/sampleScan.worker-BOHsyH97.js","engine/build/wasm/sqrctl.mjs","engine/build/wasm/sqrctl.wasm","engine/hosts/wasm/control-worker.mjs","engine/hosts/wasm/host.mjs","engine/hosts/wasm/worklet.mjs","index.html","manifest.webmanifest","icons/icon.svg","icons/icon-192.png","icons/icon-512.png","icons/apple-touch-icon.png"].map(file => new URL(file, self.registration.scope).href));
const INDEX = new URL('index.html', self.registration.scope).href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll([...ASSETS].map(url => new Request(url, { cache: 'reload' })));
  })());
});

// Switching engine versions affects every tab in the scope. Only switch early
// when the requesting editor is the sole window and is about to reload.
self.addEventListener('message', event => {
  if (event.data !== 'APPLY_UPDATE' || !event.source) return;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (windows.some(client => client.id !== event.source.id && client.url.startsWith(self.registration.scope))) {
      event.source.postMessage('OTHER_WINDOWS');
      return;
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Only the app entry point and exact build assets are cached. Runtime config,
  // server libraries and API responses must always come from the server.
  const navigation = request.mode === 'navigate' &&
    (url.pathname === new URL(self.registration.scope).pathname || url.pathname === new URL(INDEX).pathname);
  url.search = '';
  const key = navigation ? INDEX : url.href;
  if (!navigation && !ASSETS.has(key)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    return await cache.match(key) ?? fetch(request);
  })());
});
