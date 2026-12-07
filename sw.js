/* CS Department Portal Service Worker v1.0 */
const CACHE_NAME = 'csdept-portal-cache-v8';

const STATIC_PRECACHE = [
  './',
  './index.html',
  './login.html',
  './events.html',
  './resources.html',
  './insights.html',
  './dashboard.html',
  './forum.html',
  './hope.html',
  './about-developers.html',
  './c-programs.html',
  './download.html',
  './style.css',
  './phase4.css',
  './phase6.css',
  './cjp-exact.js',
  './final-polish.js',
  './nav-upgrade.js',
  './security.js',
  './login.js',
  './forum.js',
  './student-data.js',
  './manifest.json',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/icon.svg',
  './assets/cs-dept-icon.svg',
  './assets/cs-dept-logo.svg',
  './assets/logo-lockup.png',
  './assets/apple-touch-icon.png',
  './assets/about-us.jpeg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_PRECACHE).catch((err) => {
        console.warn('Some non-critical precache files failed to load:', err);
      });
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Bypass non-GET requests, Firebase realtime DB sockets, and analytics
  if (req.method !== 'GET') return;
  if (url.hostname.includes('firebaseio.com') || url.hostname.includes('firebasedatabase.app')) return;

  // Navigation requests: Network first, cache fallback
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((networkRes) => {
          if (networkRes.status === 200) {
            const copy = networkRes.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return networkRes;
        })
        .catch(() => {
          return caches.match(req).then((cached) => {
            if (cached) return cached;
            return caches.match('./index.html');
          });
        })
    );
    return;
  }

  // Static assets: Cache first, fallback to network
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) {
        // Background revalidate
        fetch(req).then((fresh) => {
          if (fresh && fresh.status === 200) {
            caches.open(CACHE_NAME).then((c) => c.put(req, fresh));
          }
        }).catch(() => {});
        return cached;
      }
      return fetch(req).then((networkRes) => {
        if (networkRes && networkRes.status === 200 && (url.protocol === 'http:' || url.protocol === 'https:')) {
          const copy = networkRes.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return networkRes;
      });
    })
  );
});
