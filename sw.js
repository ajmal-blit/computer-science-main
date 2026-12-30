/* CS Department Portal Service Worker v1.5 */
const CACHE_NAME = 'csdept-portal-cache-v15';
const CACHE_PREFIX = 'csdept-portal-';
const OFFLINE_URL = './offline.html';

// Cache only public, versioned application assets. HTML responses other than
// the dedicated offline page and all Firebase/API responses are network-only.
const SAFE_PRECACHE = [
  OFFLINE_URL,
  './style.css',
  './phase4.css',
  './phase6.css',
  './my-card-upgrade.css',
  './workbench.css',
  './workbench.js',
  './home-stats.js',
  './skeleton-loader.js',
  './manifest.json',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/icon-maskable.png',
  './assets/apple-touch-icon.png',
  './assets/icon.svg',
  './assets/cs-dept-icon.svg',
  './assets/cs-dept-logo.svg',
  './assets/logo-lockup.png'
];
const SAFE_CACHE_PATHS = new Set(SAFE_PRECACHE.map((path) => new URL(path, self.location.origin).pathname));

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SAFE_PRECACHE))
      // A failed install leaves the current worker in place and the browser
      // online; it must not activate a worker without its offline fallback.
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys
        .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
        .map((key) => caches.delete(key))
    )).then(() => self.clients.claim())
  );
});

function mayCacheStaticResponse(response) {
  if (!response || response.status !== 200 || response.type === 'opaque') return false;
  const cacheControl = response.headers.get('Cache-Control') || '';
  if (/\b(private|no-store)\b/i.test(cacheControl)) return false;
  if (response.headers.has('Set-Cookie')) return false;
  return true;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.hostname.includes('firebaseio.com') || url.hostname.includes('firebasedatabase.app')) return;

  if (req.mode === 'navigate') {
    // Never store navigation responses: this includes login, dashboard, forum,
    // and any future page that might contain user-specific content.
    event.respondWith(
      fetch(req).catch(() => caches.match(OFFLINE_URL).then((offline) => {
        if (offline) return offline;
        return new Response('You are offline. Reconnect and try again.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
        });
      }))
    );
    return;
  }

  // API, Firebase, and any authenticated request remain network-only.
  if (url.pathname.startsWith('/api/') || req.headers.has('Authorization')) return;

  // Cache public scripts, styles, fonts, and images on first use. Subsequent
  // visits can paint immediately from cache instead of waiting on each asset.
  const isStaticAsset = /\\.(?:js|css|mjs|woff2?|ttf|otf|svg|png|jpe?g|webp|avif|gif)$/i.test(url.pathname);
  if (!SAFE_CACHE_PATHS.has(url.pathname) && !isStaticAsset) return;

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((response) => {
        if (!mayCacheStaticResponse(response)) return response;
        return caches.open(CACHE_NAME)
          .then((cache) => cache.put(req, response.clone()))
          .catch(() => {})
          .then(() => response);
      }).catch(() => caches.match(req));
    })
  );
});
