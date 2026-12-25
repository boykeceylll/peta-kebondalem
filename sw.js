/* Service Worker PWA — cache halaman & data agar tetap bisa dibuka offline.
 * Naikkan CACHE_VERSION setiap kali file situs diubah agar cache diperbarui.
 * Tile peta, style, rute, dan API lintas-origin (laporan warga) tidak di-cache.
 */
const CACHE_PREFIX = 'peta-kebondalem-';
const CACHE_VERSION = CACHE_PREFIX + 'v26';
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
  './data/tambahan.json',
  './data/verifikasi.json',
  './data/sungai.geojson',
  './data/jalan-utama.geojson',
  './data/batas-perkiraan.geojson',
  './data/kamera.json',
  './data/risiko.json',
  './data/administrasi-kendal.geojson',
];

// Cari hanya di cache versi aktif, bukan di versi lama atau proyek lain.
function matchCurrent(req) {
  return caches.open(CACHE_VERSION).then((cache) => cache.match(req));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      // cache: 'reload' melewati cache HTTP browser agar semua aset dari deploy yang sama
      .then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        // Origin github.io dipakai bersama proyek lain: hapus hanya cache milik situs ini
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_VERSION)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // biarkan internet untuk tile/style/OSRM/API laporan

  // Jangan pernah cache endpoint API laporan warga (mis. bila dipasang reverse proxy same-origin).
  if (/\/api\/laporan(?:\/|$)/.test(url.pathname)) return;

  // Halaman utama diambil dari cache versi aktif, sama seperti CSS/JS-nya,
  // sehingga HTML baru tidak pernah berpasangan dengan JS lama.
  // Versi baru masuk lewat pemasangan Service Worker baru.
  if (req.mode === 'navigate') {
    const root = new URL('./', self.location.href).pathname;
    if (url.pathname === root || url.pathname === root + 'index.html') {
      event.respondWith(
        caches
          .open(CACHE_VERSION)
          .then((cache) => cache.match('./index.html'))
          .then((cached) => cached || fetch(req))
      );
      return;
    }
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
          return matchCurrent(req).then((cached) => cached || res);
        })
        .catch(() => matchCurrent(req))
    );
    return;
  }

  event.respondWith(
    matchCurrent(req).then((cached) => {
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
