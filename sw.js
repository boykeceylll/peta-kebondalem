/* Service Worker PWA — cache halaman & data agar tetap bisa dibuka offline.
 * Naikkan CACHE_VERSION setiap kali file situs diubah agar cache diperbarui.
 * Tile peta, style, dan rute (domain lain) tetap diambil dari internet.
 */
const CACHE_VERSION = 'peta-kebondalem-v11';
const ASSETS = [
  './index.html',
  './style.css',
  './app.js',
  './motion.js',
  './config.js',
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './vendor/maplibre/maplibre-gl.js',
  './vendor/maplibre/maplibre-gl.css',
  './data/fasilitas.json',
  './data/sungai.geojson',
  './data/jalan-utama.geojson',
  './data/batas-perkiraan.geojson',
  './data/kamera.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // biarkan internet untuk tile/style/OSRM

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Data JSON (fasilitas, kamera): network-first. Selalu coba jaringan dulu
  // agar data terbaru di server yang dipakai; bila gagal/offline pakai cache.
  if (/\/data\/[^/]+\.json$/i.test(url.pathname)) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
            return res;
          }
          return caches.match(req).then((cached) => cached || res);
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
        }
        return res;
      });
    })
  );
});
