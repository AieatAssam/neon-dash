/* Neon Dash service worker (hand-written; the build fills in VERSION and PRECACHE).
 * - hashed build assets (assets/*): cache-first (their names change with their content)
 * - the page (navigations, index.html): network-first, cached copy when offline
 * - everything else same-origin (icons, manifest): cache-first, refreshed in the background
 * One versioned cache; activation deletes older versions. */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = `neon-dash-${VERSION}`;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('neon-dash-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put('./index.html', res.clone());
    return res;
  } catch {
    return (await cache.match('./index.html')) || (await cache.match('./')) || Response.error();
  }
}

async function cacheFirst(req, revalidate) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  const net = fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') cache.put(req, res.clone());
    return res;
  });
  if (hit) {
    if (revalidate) net.catch(() => {});
    return hit;
  }
  return net;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const scope = new URL(self.registration.scope);
  const path = url.pathname.slice(scope.pathname.length);
  if (req.mode === 'navigate' || path === '' || path === 'index.html') {
    e.respondWith(networkFirst(req));
  } else if (path.startsWith('assets/')) {
    e.respondWith(cacheFirst(req, false));
  } else {
    e.respondWith(cacheFirst(req, true));
  }
});
