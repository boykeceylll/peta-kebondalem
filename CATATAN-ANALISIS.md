# Catatan untuk analisis (Claude)

Dokumen ini menjelaskan isi paket `peta-kebondalem` agar bisa dianalisis lebih
dalam tanpa harus menebak-nebak.

## Ringkasan

Situs peta statis (frontend tanpa server) untuk **Kelurahan Kebondalem,
Kecamatan Kendal, Kabupaten Kendal, Jawa Tengah**, dengan backend opsional
gratis **Cloudflare Workers + D1** (`backend/`) untuk laporan warga
near-realtime Fase 2. Semua file runtime frontend ada di root dan memakai path
relatif, sehingga bisa di-deploy di subpath (mis. GitHub Pages
`username.github.io/peta-kebondalem/`) maupun domain root (Netlify/Cloudflare).

- Peta: **MapLibre GL JS 5.24.2** (vendor lokal di `vendor/maplibre/`).
- Peta dasar: OpenFreeMap (`liberty` = Jalan, `positron` = Terang, `dark` =
  Gelap) dan raster **Esri World Imagery** (Satelit).
- Data fasilitas: **OpenStreetMap** via Overpass API (`data/fasilitas.json`,
  26 fasilitas, diambil 2026-12-24).
- Lapisan OSM: `data/sungai.geojson` (110 garis), `data/jalan-utama.geojson`
  (83 garis), `data/batas-perkiraan.geojson` (lingkaran radius 1 km —
  **perkiraan**, bukan batas resmi karena OSM belum punya batas kelurahan).
- Rute: **OSRM** publik (`router.project-osrm.org`) untuk jarak & perkiraan
  waktu tempuh kendaraan.
- Terrain 3D: **AWS Terrain Tiles** (`encoding: terrarium`) + `hillshade` +
  `map.setTerrain({ exaggeration: 1.5 })`.
- PWA: `manifest.webmanifest`, ikon 180/192/512, service worker manual `sw.js`
  (`CACHE_VERSION = peta-kebondalem-v27`). API laporan tidak di-cache. Request
  navigasi memakai network-first (fallback cache saat offline) dan response
  redirected (mis. `/index.html` → `/` di Cloudflare Pages) tidak pernah
  disimpan/dikembalikan; hanya response ok yang di-cache, setiap `respondWith`
  selalu menghasilkan `Response`.
- Laporan warga near-realtime (Fase 2): daftar laporan dengan batas koordinat
  Kecamatan Kendal, rate limit per hash IP, CORS origin terdaftar, Turnstile
  (opsional), auto-expire default 48 jam, moderasi admin Bearer token, dan cron
  pembersihan harian (`0 19 * * *` UTC).
- Kamera publik: `data/kamera.json` sengaja `items: []`; hanya untuk kamera
  desa/instansi resmi yang diizinkan. Tidak ada CCTV pribadi/stream dibobol.

## Struktur file penting

```
index.html            Struktur UI, dialog kontribusi, kamera, bottom sheet darurat/lapisan/info
style.css             Semua styling + media query HP ≤420px
app.js                Logika MapLibre, marker, filter, rute OSRM, PWA, format jam, dialog
config.js             window.PETA_CONFIG (githubRepo, googleFormUrl, kontakEmail, osrmUrl, laporanApiUrl, turnstileSiteKey)
backend/              Backend opsional Cloudflare Worker + D1 untuk laporan warga (tidak ikut dist/)
  wrangler.toml       Konfigurasi Worker, binding D1, CORS, cron pembersihan
  schema.sql          Skema tabel laporan + indeks
  src/index.js        API /api/laporan (GET publik, POST tulis, PATCH moderasi admin)
  uji/uji-worker.mjs  Uji backend lokal (node:sqlite)
sw.js                 Service worker cache app shell + data
manifest.webmanifest  Manifest PWA
netlify.toml          Build Netlify: node skrip/siapkan-deploy.mjs -> dist
wrangler.toml         Konfigurasi Cloudflare Pages (pages_build_output_dir = ./dist)
_headers              Header cache untuk Netlify/Cloudflare Pages
.nojekyll             Agar GitHub Pages tidak memproses Jekyll
.github/workflows/pages.yml  Workflow deploy GitHub Pages (Actions)
skrip/siapkan-deploy.mjs     Salin file runtime ke dist/ + verifikasi aset sw.js
skrip/buat-paket.py          Pembuat ZIP bersih untuk analisis
skrip/segarkan-data.mjs      Ambil ulang fasilitas dari Overpass (tolak respons ber-remark, tidak menimpa data lama)
skrip/segarkan-lapisan.mjs   Ambil ulang sungai/jalan + buat batas perkiraan
skrip/buat-ikon.py           Buat ulang ikon PNG (Pillow)
```

`vendor/leaflet/` adalah library lama yang tidak dipakai dan tidak disertakan
dalam paket/deploy. `*.bak-*` adalah backup lokal dan tidak disertakan.

## Fitur yang sudah diimplementasikan

1. Peta dasar Jalan/Satelit/Terang/Gelap lewat tombol **Lapisan** di atas peta.
2. Rute OSRM + jarak/waktu tempuh; **Rute** jadi tombol utama di kartu fasilitas.
3. Multi-layer: sungai, jalan utama, batas perkiraan, terrain bukit 3D, layer
   tematik = chip kategori fasilitas.
4. Kontribusi warga: menu "Lainnya" → "Usul / Laporkan" membuka dialog yang
   mengirim laporan ke backend Cloudflare Worker + D1 bila `laporanApiUrl`
   diisi di `config.js` (laporan tampil near-realtime dengan status awal
   "belum diverifikasi", lalu kedaluwarsa otomatis). Bila URL kosong/server
   gagal, fallback ke teks laporan salin/GitHub Issue/mailto/Google Form.
5. PWA/offline: halaman + JSON/GeoJSON di-cache; tile peta, style, OSRM, dan
   API laporan tetap butuh internet (tidak di-cache).
6. Bilah bawah selalu tampil: **Terdekat** (geolocation + urutkan jarak) dan
   **Darurat** (bottom sheet 112/110/113/119). Mode lapangan memperbesar font.
7. Chip kategori satu baris, bisa digeser horizontal; ketuk = hanya kategori
   itu, **Semua** = reset.
8. Teks bantuan dipindah ke tombol **Info**; tombol **Lapisan** membuka bottom
   sheet kontrol peta; atribusi OSM tetap terlihat di dalam peta (`compact:
   false`) dan footer.
9. Jam buka OSM diterjemahkan saat tampil (`formatJam` di `app.js`): `24/7` →
   `Buka 24 jam`, `Mo-Fr 08:00-17:00` → `Sen–Jum, 08.00–17.00`, dst. Data JSON
   tidak diubah.
10. Kartu fasilitas ringkas: badge + jarak satu baris, teks kecil, aksi Rute
    (primary) / Lihat peta / OSM.
11. Empat tombol atas (Tampilan 3D, Mode lapangan, Usul / Laporkan, Kamera
    publik) digabung ke satu menu **Lainnya** (bottom sheet).

## Titik yang perlu ditinjau

- **OSRM demo** (`router.project-osrm.org`) gratis tanpa API key tetapi
  dibatasi untuk pemakaian wajar; untuk trafik nyata sebaiknya OSRM sendiri
  atau layanan lain lewat `config.js` (`osrmUrl`).
- **Atribusi & lisensi**: data OSM wajib © OpenStreetMap contributors (ODbL);
  tile Esri punya atribusi sendiri; cek kelengkapan atribusi di semua basemap.
- **Service worker**: navigasi halaman network-first dengan fallback cache
  (lalu 503) saat offline; aset statis lain cache-first; `data/*.json`
  network-first. Hanya response ok yang di-cache; response redirected tidak
  pernah disimpan/dikembalikan. Setiap file runtime berubah harus menaikkan
  `CACHE_VERSION` di `sw.js`; cache versi lama dihapus saat `activate` dengan
  `skipWaiting()` + `clients.claim()`.
- **Geolocation & PWA** hanya aktif di secure context: `localhost`/`127.0.0.1`
  atau HTTPS (Netlify/Cloudflare/GitHub Pages sudah HTTPS).
- **Laporan warga**: frontend memakai polling 25 detik hanya saat tab terlihat
  dan kembali ke alur lama bila `laporanApiUrl` kosong/tidak dapat dihubungi.
  Backend gratis (Workers Free + D1 Free) perlu di-deploy sendiri ke akun
  Cloudflare; tanpa itu laporan tidak tersimpan otomatis. Laporan warga belum
  tentu benar, bukan peringatan resmi, dan bukan layanan darurat
  (112/110/113/119). Laporan terverifikasi admin tetap bukan jaminan lapangan.
- **Batas perkiraan** radius 1 km bukan batas resmi kelurahan.
- **Data OSM** bisa belum lengkap; verifikasi lapangan untuk fasilitas penting.
- **Kamera publik**: hanya kamera resmi yang diizinkan; jangan menambah CCTV
  pribadi, stream yang dibobol, atau pemantauan orang tanpa izin.
- **Rahasia**: `config.js` publik — jangan menaruh token/API key rahasia.
  Rahasia backend (`ADMIN_TOKEN`, `TURNSTILE_SECRET`, `IP_HASH_SALT`) hanya
  lewat Worker Secret / `.dev.vars` lokal (diabaikan git).
- **Pengujian**: sudah diuji sintaks, validasi id/aset, uji DOM (jsdom) untuk
  alur utama Fase 1/admin/Fase 2 (laporan, polling, fallback), uji backend
  Worker via `node:sqlite`, dan HTTP 200 lokal; **belum** diuji visual di
  browser nyata/HP 360px, belum diuji offline service worker di browser nyata,
  dan backend belum di-deploy live ke Cloudflare (butuh akun/kredensial user).

## Konfigurasi deploy

- **GitHub Pages**: workflow `.github/workflows/pages.yml`; push ke `main`,
  lalu Settings → Pages → Source: GitHub Actions.
- **Netlify**: `netlify.toml` (`node skrip/siapkan-deploy.mjs`, publish `dist`).
- **Cloudflare Pages**: build command `node skrip/siapkan-deploy.mjs`, output
  `dist`; `wrangler.toml` sudah menyetel `pages_build_output_dir = "./dist"`.
- Build lokal: `node skrip/siapkan-deploy.mjs` → folder `dist/`.
- ZIP analisis: `python skrip/buat-paket.py`.
