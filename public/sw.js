// sw.js: offline backup service worker — caches the app shell and same-origin static assets.
// It only handles same-origin GET requests; Firebase, Google and every other origin are left to the browser.

const CACHE = 'lend4iu-v5';
const SHELL = ['/', '/index.html'];
const PLATES = [1, 2, 3, 4].map((n) => `/notebook/plate-${n}.webp`);
const FONTS = ['/fonts/kalam-400-latin.woff2', '/fonts/kalam-700-latin.woff2', '/brand-bird.png', '/favicon.png'];

const ASSET_REF = /(?:^|["'(=\s])\/?(assets\/[\w.\-]+\.(?:js|css))/g;
const RELATIVE_REF = /["']\.\/([\w.\-]+\.js)["']/g;

function assetRefs(text, relativeToAssets) {
  const found = new Set();
  for (const match of text.matchAll(ASSET_REF)) found.add('/' + match[1]);
  if (relativeToAssets) for (const match of text.matchAll(RELATIVE_REF)) found.add('/assets/' + match[1]);
  return found;
}

async function precacheAll(cache) {
  await cache.addAll(SHELL);
  const urls = new Set([...PLATES, ...FONTS]);
  const html = await (await cache.match('/index.html')).text();
  for (const url of assetRefs(html, false)) urls.add(url);

  // One level deep: Vite dynamic-import chunks (e.g. the Firebase chunks) referenced from the entry scripts.
  const scripts = [...urls].filter((url) => url.endsWith('.js'));
  await Promise.all(
    scripts.map(async (url) => {
      try {
        const response = await fetch(url);
        if (!response.ok) return;
        await cache.put(url, response.clone());
        for (const ref of assetRefs(await response.text(), true)) urls.add(ref);
      } catch {
        // the individual add below will retry; a failure must not abort the install
      }
    }),
  );

  await Promise.all([...urls].map((url) => cache.add(url).catch(() => undefined)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then(precacheAll));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

async function networkFirstNavigation(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put('/index.html', response.clone());
    return response;
  } catch {
    return (await cache.match('/index.html')) || (await cache.match('/')) || Response.error();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(request));
    return;
  }
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/') || url.pathname.startsWith('/notebook/') || url.pathname.startsWith('/fonts/') || url.pathname === '/manifest.webmanifest' || url.pathname === '/favicon.png' || url.pathname === '/brand-bird.png') {
    event.respondWith(cacheFirst(request));
  }
});
