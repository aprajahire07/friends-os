/**
 * FRIEND OS — Progressive Web App Service Worker
 * 
 * STRICT CACHING POLICY:
 * - Caches ONLY static application assets (HTML shell, JS, CSS, fonts, app icons).
 * - NEVER caches Supabase API calls (Auth, REST, Storage, Realtime, WebSockets).
 * - NEVER caches sensitive credentials, passwords, or user-specific records.
 * - Uses Network-First for navigation so new deployments are served immediately.
 */

const CACHE_NAME = 'friend-os-shell-v3';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/favicon.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-192.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png'
];

// URLs/patterns that must NEVER be cached or intercepted by Service Worker
function isDynamicOrExcluded(url) {
  // Never intercept cross-origin requests (Supabase, CDNs, fonts, avatars, etc.)
  if (url.origin !== self.location.origin) {
    return true;
  }

  const pathname = url.pathname;

  // Internal API endpoints & service worker itself
  if (pathname.startsWith('/api/') || pathname === '/sw.js') {
    return true;
  }

  // Vite dev server module & HMR endpoints (caching these breaks Chrome across reloads)
  if (
    pathname.startsWith('/src/') ||
    pathname.startsWith('/@vite/') ||
    pathname.startsWith('/@react-refresh') ||
    pathname.startsWith('/@fs/') ||
    pathname.startsWith('/@id/') ||
    pathname.startsWith('/node_modules/')
  ) {
    return true;
  }

  return false;
}

function isCacheableStaticAsset(pathname) {
  return /\.(?:png|jpe?g|svg|webp|ico|woff2?|ttf|webmanifest|json)$/i.test(pathname);
}

// Install Event — Pre-cache core shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch((err) => {
        console.warn('PWA Pre-cache item note:', err);
      });
    })
  );
  // Auto-activate new worker immediately
  self.skipWaiting();
});

// Activate Event — Purge stale legacy caches & claim clients
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((name) => {
          if (name !== CACHE_NAME) {
            console.log('Purging legacy cache:', name);
            return caches.delete(name);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Fetch Event — Safe routing
self.addEventListener('fetch', (event) => {
  const request = event.request;
  
  // Only process GET requests; never touch POST/PUT/PATCH/DELETE
  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);

  // Strictly skip cross-origin, API, and Vite dev requests
  if (isDynamicOrExcluded(url)) {
    return;
  }

  // Navigation requests (HTML pages): Network-First
  // Ensures user always gets the freshest deployed version with fallback to cached shell when offline
  if (request.mode === 'navigate' || request.destination === 'document') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/', copy));
          }
          return response;
        })
        .catch(() => {
          return caches.match('/index.html').then((cached) => cached || caches.match('/'));
        })
    );
    return;
  }

  // Production hashed JS/CSS bundles: Network-First & never cache HTML fallback under asset URLs
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          const contentType = (networkResponse.headers.get('content-type') || '').toLowerCase();
          if (
            networkResponse &&
            networkResponse.status === 200 &&
            networkResponse.type === 'basic' &&
            !contentType.includes('text/html')
          ) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, responseToCache));
          }
          return networkResponse;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // Only cache known static shell assets (icons, manifests, fonts) with Stale-While-Revalidate
  if (isCacheableStaticAsset(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        const fetchPromise = fetch(request)
          .then((networkResponse) => {
            const contentType = (networkResponse.headers.get('content-type') || '').toLowerCase();
            if (
              networkResponse &&
              networkResponse.status === 200 &&
              networkResponse.type === 'basic' &&
              !contentType.includes('text/html')
            ) {
              const responseToCache = networkResponse.clone();
              caches.open(CACHE_NAME).then((cache) => {
                cache.put(request, responseToCache);
              });
            }
            return networkResponse;
          })
          .catch(() => cachedResponse);

        return cachedResponse || fetchPromise;
      })
    );
  }
});

// Message listener for manual update triggers
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

