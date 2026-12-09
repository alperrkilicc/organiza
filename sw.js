/**
 * ORGANİZA - Service Worker
 * Çevrimdışı çalışma ve sürüm kontrolü sağlar.
 */

const CACHE_NAME = 'organiza-cache-v1.0.2';

const STATIC_ASSETS = [
    './',
    './index.html',
    './style.css',
    './database.js',
    './seating.js',
    './export.js',
    './app.js',
    './manifest.json',
    './assets/icon-192.svg',
    './assets/icon-512.svg'
];

// Kurulum: Statik dosyaları önbelleğe al
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => {
            return cache.addAll(STATIC_ASSETS);
        })
    );
    self.skipWaiting();
});

// Etkinleştirme: Eski önbellek sürümlerini temizle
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
        })
    );
    self.clients.claim();
});

// Ağ İstekleri: Önce Önbellek, Yoksa Ağ (Cache-First, Network Fallback)
self.addEventListener('fetch', (event) => {
    if (event.request.method !== 'GET') return;

    event.respondWith(
        caches.match(event.request).then((cachedResponse) => {
            if (cachedResponse) {
                return cachedResponse;
            }
            return fetch(event.request)
                .then((networkResponse) => {
                    if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
                        const responseClone = networkResponse.clone();
                        caches.open(CACHE_NAME).then((cache) => {
                            cache.put(event.request, responseClone);
                        });
                    }
                    return networkResponse;
                })
                .catch(() => {
                    // Çevrimdışı ve sayfa isteği ise index.html döndür
                    if (event.request.mode === 'navigate') {
                        return caches.match('./index.html');
                    }
                });
        })
    );
});
