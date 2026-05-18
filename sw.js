const CACHE_VERSION = 'pwa-feature-lab-v1';
const APP_SHELL_CACHE = `${CACHE_VERSION}-shell`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;
const OFFLINE_URL = './offline.html';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './offline.html',
  './demo-data.json',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
  './assets/icons/icon.svg',
  './assets/screenshots/feature-grid.png',
  './assets/screenshots/mobile-dashboard.png'
];

const swState = {
  installed: false,
  activated: false,
  cacheVersion: CACHE_VERSION
};

async function broadcast(message) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
  await Promise.all(clients.map((client) => client.postMessage(message)));
}

async function sendStatus(target) {
  const payload = {
    type: 'SW_STATUS',
    payload: {
      installed: swState.installed,
      activated: swState.activated,
      cacheVersion: swState.cacheVersion
    }
  };

  if (target && typeof target.postMessage === 'function') {
    target.postMessage(payload);
    return;
  }

  await broadcast(payload);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_SHELL_CACHE).then((cache) => cache.addAll(APP_SHELL)).then(async () => {
      swState.installed = true;
      await broadcast({ type: 'SW_EVENT', payload: 'install' });
      await sendStatus();
      await self.skipWaiting();
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => ![APP_SHELL_CACHE, RUNTIME_CACHE].includes(key)).map((key) => caches.delete(key)))
    ).then(async () => {
      swState.activated = true;
      await self.clients.claim();
      await broadcast({ type: 'SW_EVENT', payload: 'activate' });
      await sendStatus();
    })
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== 'GET') return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
          return response;
        })
        .catch(async () => (await caches.match(request)) || caches.match(OFFLINE_URL))
    );
    return;
  }

  if (url.pathname.endsWith('/demo-data.json') || url.pathname.endsWith('demo-data.json')) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (cache) => {
        try {
          const fresh = await fetch(request);
          cache.put(request, fresh.clone());
          return fresh;
        } catch (error) {
          return (await cache.match(request)) || (await caches.match(request));
        }
      })
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((response) => {
          if (!response || response.status !== 200 || response.type === 'opaque') return response;
          const copy = response.clone();
          caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
          return response;
        })
        .catch(() => new Response('', { status: 504, statusText: 'Offline' }));
    })
  );
});

self.addEventListener('message', (event) => {
  const message = event.data || {};

  if (message.type === 'GET_STATUS') {
    event.waitUntil(sendStatus(event.source));
    return;
  }

  if (message.type === 'SKIP_WAITING') {
    event.waitUntil(self.skipWaiting());
    return;
  }

  if (message.type === 'CLEAR_CACHES') {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((key) => caches.delete(key)))).then(async () => {
        const cache = await caches.open(APP_SHELL_CACHE);
        await cache.addAll(APP_SHELL);
        await broadcast({ type: 'SW_EVENT', payload: 'caches-cleared' });
        await sendStatus();
      })
    );
  }
});
