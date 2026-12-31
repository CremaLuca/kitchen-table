/* Kitchen table service worker: offline read cache, push notifications. Plain JS, no build step. */
const VERSION = 'v2';
const STATIC = `kt-static-${VERSION}`;
const PAGES = `kt-pages-${VERSION}`;
const DATA = `kt-data-${VERSION}`;
const KEEP = [STATIC, PAGES, DATA];

// Never cached: credentials, admin data, one-time links and downloads.
const UNCACHED_API = [
  '/api/auth/',
  '/api/v1/auth/',
  '/api/v1/admin/',
  '/api/v1/api-keys',
  '/api/v1/invites/',
  '/api/v1/password-resets/',
  '/api/v1/push/',
  '/api/v1/transactions/export.csv',
  '/api/v1/health',
];
// Calls after which the data of the previous user must not be served any more.
const SESSION_CHANGES = [
  '/api/v1/auth/login',
  '/api/v1/auth/logout',
  '/api/v1/auth/provider-logout',
  '/api/v1/invites/',
];

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith('kt-') && !KEEP.includes(name)) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'clear-data') event.waitUntil(caches.delete(DATA));
});

const MAX_ENTRIES = 200;

async function trim(cache) {
  const keys = await cache.keys();
  // Keys come oldest first.
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) await cache.delete(key);
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(request, response.clone());
      await trim(cache);
    }
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw error;
  }
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

/** An offline navigation falls back to any cached page of the app, which then loads its data from the cache. */
async function navigate(request) {
  try {
    return await networkFirst(request, PAGES);
  } catch (error) {
    const cache = await caches.open(PAGES);
    for (const path of ['/calendar', '/']) {
      const shell = await cache.match(path);
      if (shell) return shell;
    }
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/api/auth/callback/')) {
    event.respondWith(
      (async () => {
        await caches.delete(DATA);
        return fetch(request);
      })(),
    );
    return;
  }

  if (request.method !== 'GET') {
    // Writes always go to the network; the app queues them itself when that fails.
    if (SESSION_CHANGES.some((p) => url.pathname.startsWith(p))) {
      event.respondWith(
        (async () => {
          const response = await fetch(request);
          if (response.ok) await caches.delete(DATA);
          return response;
        })(),
      );
    }
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    if (UNCACHED_API.some((p) => url.pathname.startsWith(p))) return;
    event.respondWith(networkFirst(request, DATA));
  } else if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(cacheFirst(request, STATIC));
  } else if (url.pathname.startsWith('/_next/')) {
    return;
  } else if (request.mode === 'navigate') {
    event.respondWith(navigate(request));
  } else {
    // Route payloads Next.js fetches while navigating on the client.
    event.respondWith(networkFirst(request, PAGES));
  }
});

self.addEventListener('push', (event) => {
  let data;
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Kitchen table', {
      body: data.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url: data.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  let target = new URL('/', self.location.origin);
  try {
    const requested = new URL(event.notification.data.url, self.location.origin);
    if (requested.origin === self.location.origin) target = requested;
  } catch {
    // Keep the app root.
  }
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if ('focus' in client) {
          await client.focus();
          if ('navigate' in client) await client.navigate(target.href);
          return;
        }
      }
      await self.clients.openWindow(target.href);
    })(),
  );
});
