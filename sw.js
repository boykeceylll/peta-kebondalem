/* Service Worker PWA — cache halaman & data agar tetap bisa dibuka offline.
 * Naikkan CACHE_VERSION setiap kali file situs diubah agar cache diperbarui.
 * Aturan:
 * - Navigasi halaman: network-first, fallback ke cache saat offline/gagal.
 * - Response redirected (mis. Cloudflare Pages mengalihkan /index.html ke /)
 *   tidak pernah disimpan atau dikembalikan; response dibangun ulang tanpa
 *   flag redirected.
 * - Hanya response ok (2xx) yang di-cache.
 * - Setiap respondWith selalu menghasilkan Response (fallback 503), tidak
 *   pernah undefined atau promise yang gagal.
 * - Tile peta, style, rute, dan API lintas-origin (laporan warga) tidak di-cache.
 */
const CACHE_PREFIX = 'peta-kebondalem-';
const CACHE_VERSION = CACHE_PREFIX + 'v40';
const ASSETS = [
  './index.html',
  './style.css',
  './bahasa/id.js',
  './bahasa/en.js',
  './bahasa/bahasa.js',
  './app.js',
  './peta2d.js',
  './motion.js',
  './config.js',
  './manifest.webmanifest',
  './fonts/plus-jakarta-sans-latin.woff2',
  './icons/pola-latar.svg',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './vendor/maplibre/maplibre-gl.js',
  './vendor/maplibre/maplibre-gl.css',
  './vendor/leaflet/leaflet.js',
  './vendor/leaflet/leaflet.css',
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

const SCOPE_ROOT = new URL('./', self.location.href);
const ROOT_URL = SCOPE_ROOT.href;
const INDEX_URL = new URL('./index.html', self.location.href).href;

// Response darurat yang selalu valid (dipakai bila cache & jaringan gagal).
function responDarurat(pesan, status) {
  const kode = status || 503;
  return new Response(pesan || 'Tidak tersedia offline.', {
    status: kode,
    statusText: kode === 503 ? 'Service Unavailable' : '',
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

// Bangun ulang response redirected menjadi Response biasa (redirected=false)
// agar aman dipakai untuk navigasi dan disimpan ke Cache API.
function tanpaRedirect(res) {
  if (!res) return null;
  if (!res.redirected) return res;
  const headers = new Headers(res.headers || {});
  // Body hasil fetch sudah didekode; header ini bisa membuat pembacaan ganda salah.
  headers.delete('content-encoding');
  headers.delete('content-length');
  try {
    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText || '',
      headers,
    });
  } catch (err) {
    return responDarurat('Gagal menyiapkan halaman.', 502);
  }
}

// Hanya response ok yang boleh di-cache/dikembalikan sebagai sukses.
function responOkBersih(res) {
  if (!res || !res.ok) return null;
  const bersih = tanpaRedirect(res);
  return bersih && bersih.ok && !bersih.redirected ? bersih : null;
}

function ambilCache(req) {
  return caches
    .open(CACHE_VERSION)
    .then((cache) => cache.match(req))
    .then((res) => (res && res.ok && !res.redirected ? res : null))
    .catch(() => null);
}

function ambilIndex() {
  return ambilCache(INDEX_URL).then((cached) => cached || ambilCache(ROOT_URL));
}

// Simpan salinan response yang sudah bersih (ok, tidak redirected).
function simpanRespon(event, req, resBersih) {
  if (!resBersih || !resBersih.ok || resBersih.redirected) return;
  let salinan;
  try {
    salinan = resBersih.clone();
  } catch (err) {
    return;
  }
  const kerja = caches
    .open(CACHE_VERSION)
    .then((cache) => cache.put(req, salinan))
    .catch(() => {});
  if (event && typeof event.waitUntil === 'function') event.waitUntil(kerja);
}

// Pastikan setiap respondWith selalu resolve ke Response yang tidak redirected.
function jawab(event, kerja) {
  event.respondWith(
    Promise.resolve()
      .then(kerja)
      .then((res) => tanpaRedirect(res) || responDarurat())
      .catch(() => responDarurat())
  );
}

// Precache app shell. /index.html dialihkan Cloudflare Pages ke /, jadi untuk
// halaman utama ambil root (200) lalu simpan dengan kunci index.html.
function precache() {
  return caches.open(CACHE_VERSION).then((cache) =>
    Promise.all(
      ASSETS.map((asset) => {
        const halamanUtama = asset === './index.html';
        const sumber = new URL(halamanUtama ? './' : asset, self.location.href).href;
        const kunci = halamanUtama ? INDEX_URL : sumber;
        return fetch(new Request(sumber, { cache: 'reload' }))
          .then((res) => {
            const bersih = responOkBersih(res);
            if (!bersih) return null;
            return cache.put(kunci, bersih);
          })
          .catch(() => null);
      })
    ).then(() => undefined)
  );
}

// Navigasi: network-first; bila jaringan gagal/offline pakai cache halaman utama.
function tanganiNavigasi(event, req) {
  return fetch(req)
    .then((res) => {
      const bersih = responOkBersih(res);
      if (bersih) {
        simpanRespon(event, INDEX_URL, bersih);
        return bersih;
      }
      return ambilIndex().then((cached) => cached || tanpaRedirect(res) || responDarurat());
    })
    .catch(() =>
      ambilIndex().then((cached) => cached || responDarurat('Halaman belum tersedia offline.'))
    );
}

// Data JSON (fasilitas, kamera, risiko, wilayah): network-first, fallback cache.
function tanganiData(event, req) {
  return fetch(req)
    .then((res) => {
      const bersih = responOkBersih(res);
      if (bersih) {
        simpanRespon(event, req, bersih);
        return bersih;
      }
      return ambilCache(req).then((cached) => cached || tanpaRedirect(res) || responDarurat());
    })
    .catch(() =>
      ambilCache(req).then((cached) => cached || responDarurat('Data belum tersedia offline.'))
    );
}

// Aset statis lain: cache-first; bila tidak ada di cache ambil dari jaringan.
function tanganiAset(event, req) {
  return ambilCache(req).then((cached) => {
    if (cached) return cached;
    return fetch(req)
      .then((res) => {
        const bersih = responOkBersih(res);
        if (bersih) {
          simpanRespon(event, req, bersih);
          return bersih;
        }
        return tanpaRedirect(res) || responDarurat();
      })
      .catch(() => responDarurat('Aset belum tersedia offline.'));
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    precache()
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .catch(() => [])
      .then((keys) =>
        // Origin github.io dipakai bersama proyek lain: hapus hanya cache milik situs ini
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_VERSION)
            .map((key) => caches.delete(key).catch(() => false))
        )
      )
      .catch(() => {})
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req || req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // biarkan internet untuk tile/style/OSRM/API laporan

  // Halaman pengelola tidak boleh masuk cache, apalagi tersimpan sebagai halaman utama.
  if (/\/admin(?:\.html|\.js|\.css)?\/?$/.test(url.pathname)) return;

  // Jangan pernah cache endpoint API laporan warga (mis. bila dipasang reverse proxy same-origin).
  if (/\/api\/laporan(?:\/|$)/.test(url.pathname)) return;

  if (req.mode === 'navigate') {
    jawab(event, () => tanganiNavigasi(event, req));
    return;
  }

  if (/\/data\/[^/]+\.json$/i.test(url.pathname)) {
    jawab(event, () => tanganiData(event, req));
    return;
  }

  jawab(event, () => tanganiAset(event, req));
});
