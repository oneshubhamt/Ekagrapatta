/* Ekagra Patta v{{APP_VERSION}} — Offline-First Service Worker */
const CACHE_NAME = '{{CACHE_NAME}}';
const CORE_PRECACHE_URLS = [
  './',
  './manifest.webmanifest',
  './icons/icon.svg',
  './{{APP_CSS}}',
  './{{APP_JS}}'
];
const ICON_PRECACHE_URLS = [
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png',
  './icons/apple-touch-icon.png'
];
const SCOPE_PATH = new URL('./', self.registration?.scope || self.location.href).pathname;

function isCacheableStaticAsset(pathname) {
  if (!pathname.startsWith(SCOPE_PATH)) return false;
  const rel = pathname.slice(SCOPE_PATH.length);
  if (rel === 'manifest.webmanifest') return true;
  if (rel.startsWith('icons/') && !rel.split('/').includes('..')) return true;
  return /^app\.[a-f0-9]{10}\.(?:js|css)$/.test(rel);
}

function isOAuthCallback(url) {
  if (!url.pathname.startsWith(SCOPE_PATH)) return false;
  const rel = url.pathname.slice(SCOPE_PATH.length);
  if (rel.startsWith('oauth/') || rel.startsWith('__/auth/')) return true;
  return url.searchParams.has('state') && (url.searchParams.has('code') || url.searchParams.has('error'));
}

function isCanonicalAppShell(url) {
  return (url.pathname === SCOPE_PATH || url.pathname === `${SCOPE_PATH}index.html`) && !url.search;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(CORE_PRECACHE_URLS.map((url) => new Request(url, { cache: 'reload' })));
      await Promise.allSettled(
        ICON_PRECACHE_URLS.map((url) =>
          fetch(new Request(url, { cache: 'reload' })).then((res) => {
            if (res && res.ok && res.type === 'basic' && !res.redirected) {
              return cache.put(url, res);
            }
            return undefined;
          })
        )
      );
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('ekagrapatta-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === `${SCOPE_PATH}sw.js`) return;

  if (req.mode === 'navigate') {
    if (isOAuthCallback(url)) return;
    event.respondWith(
      caches.match('./', { cacheName: CACHE_NAME, ignoreSearch: true }).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok && res.type === 'basic' && !res.redirected && isCanonicalAppShell(url)) {
            const copy = res.clone();
            event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put('./', copy)).catch(() => {}));
          }
          return res;
        }).catch(() => new Response('Offline — reload once connected.', {
          status: 503,
          statusText: 'Offline',
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        }));
      })
    );
    return;
  }

  event.respondWith(
    caches.match(req, { cacheName: CACHE_NAME, ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic' && !res.redirected && isCacheableStaticAsset(url.pathname)) {
          const copy = res.clone();
          event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {}));
        }
        return res;
      }).catch(() => new Response('', { status: 503, statusText: 'Offline' }));
    })
  );
});
