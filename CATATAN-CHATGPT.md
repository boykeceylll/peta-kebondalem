# Brief untuk ChatGPT — Arsitektur tombol interaktif & loading bervariasi

Dokumen ini untuk dibaca pertama kali sebelum mengubah kode. Proyek: situs peta
statis **Peta Fasilitas Umum Kebondalem, Kendal** (tanpa backend, tanpa build
wajib, tanpa framework; HTML + CSS + vanilla JS + MapLibre lokal + PWA).

## Tujuan tugas

Tambahkan **arsitektur interaksi tombol/aksi** dengan pola loading dan umpan
balik yang bervariasi untuk setiap bagian, sehingga setiap klik terasa responsif
dan tidak ada lagi tombol yang diam saat proses berjalan. Contoh arah:
- tombol **Rute** → spinner/teks bertahap "Menghitung rute…" + progress bar
  tipis, bisa dibatalkan, fallback error.
- **Terdekat** → state bertahap "Mengambil lokasi…" + denyut marker/status.
- **Lapisan / ganti peta dasar / terrain** → indikator loading di atas peta,
  tombol/opsi terkunci sementara tanpa membuat UI diam.
- **Chip kategori, cari, urutkan** → transisi halus/skeleton kartu, tanpa
  mengubah hasil data.
- **Menu Lainnya → dialog Kontribusi/Kamera** → transisi sheet + loading state
  singkat saat menyiapkan konten, feedback saat menyalin laporan.
- **Darurat / Info** → animasi buka-tutup yang konsisten, tetap aksesibel.

## Batasan keras (wajib dipatuhi)

1. **Jangan ubah file di `data/`** (JSON/GeoJSON). Tampilan boleh diolah di JS.
2. Tetap **situs statis, gratis, publik, tanpa backend**, tanpa dependensi
   eksternal/framework baru; semua path relatif agar bisa di subpath.
3. Jangan rusak fitur lama: pencarian, filter chip (pilihan tunggal + Semua),
   urutan, rute OSRM (street), marker & popup, `formatJam`, Lapisan (Jalan/
   Satelit/Terang/Gelap, sungai, jalan utama, batas perkiraan, terrain 3D),
   Info, Terdekat (geolocation), Darurat (112/110/113/119), menu **Lainnya**
   (Tampilan 3D, Mode lapangan, Usul/Laporkan, Kamera publik), PWA/offline.
4. **Aksesibilitas & kegagalan**: tombol harus punya `disabled`/`aria-busy`
   saat proses, status lewat `aria-live`/`#locNote` atau live region, punya
   timeout/error handling dan selalu mengembalikan state semula (jangan
   tersangkut loading). Hormati `prefers-reduced-motion`.
5. Jangan menambah fitur pelacakan orang/CCTV pribadi. Jangan menyimpan rahasia
   di `config.js` (file publik).
6. Jika mengubah file app shell (`index.html`, `style.css`, `app.js`, dll.),
   naikkan `CACHE_VERSION` di `sw.js` (saat ini `peta-kebondalem-v18`) dan
   perbarui aset bila ada file baru. `data/*.json` sudah network-first.
7. Tidak ada toolchain wajib: jaga sintaks ES5/ES2015 yang kompatibel dengan
   `app.js` saat ini (IIFE, `var`, `function`) atau jelaskan bila perlu naik.
8. Jangan menghapus/menimpa data secara manual. Backup bukan bagian repo.

## Peta kode saat ini

- **`index.html`** — struktur UI:
  - topbar kartu atas: satu tombol `#btnMore` "Lainnya" → `<dialog id="moreSheet">`
    berisi `#btn3d`, `#btnField`, `#btnContrib`, `#btnCamera` + `#moreClose`.
  - peta: `.map-toolbar` berisi `#btnLayers`, `#btnInfo`; `#map`; `#routeBox`.
  - kartu daftar: `#search`, `#sort`, `#chips`, `#info`, `#list`.
  - footer `#footer`.
  - dialog: `#contribDialog`, `#cameraDialog`; bottom sheet: `#layerSheet`,
    `#infoDialog`, `#emergencySheet`, `#moreSheet`.
  - bilah bawah tetap: `#fieldBar` berisi `#fieldNear` "Terdekat" dan
    `#btnEmergency` "Darurat".
- **`style.css`** — custom properties `--bg --card --text --muted --line
  --accent --danger`; komponen `.card`, `.topbar`, `.chips/.chip`,
  `.item/.actions/.primary`, `.map-toolbar`, `.bottom-sheet`, `.field-bar`,
  `.more-actions`, `.emergency-grid`, media query `≤420px`, kelas
  `body.field-mode`.
- **`app.js`** — IIFE tunggal. Bagian penting:
  - `state` (data, active Set kategori, markers Map, route, terrain, geo,
    basemap, is3D, cameras) + `styleReady`.
  - `popupHtml`, `formatJam`, `distanceText`, `haversineM`.
  - MapLibre: `ensureBuildings3D`, `applyOverlayVisibility`, `ensureRouteLayers`,
    `setRouteData`, `ensureOverlays`, `applyTerrainLayer`, `enableTerrain`,
    `disableTerrain`, `setBasemap` (`styleReady=false; map.setStyle(style,
    {diff:false})`), `set3D`, `loadLayers`.
  - `renderChips` (klik chip = `state.active = new Set([cat.id])`; Semua =
    `new Set(allCategoryIds())`), `visibleItems`, `syncMarkers`, `renderList`,
    `focusItem`, `render`, `updateFooter`.
  - `renderCameras`, `openCameraDialog`, `fillCategorySelect`, `openingContrib`,
    `buildReport`, `copy` dsb.
  - `setLocStatus` + `locate` (geolocation, progress via `#locNote`).
  - `openSheet(dlg)` / `closeSheet(dlg)` (helper showModal/close fallback).
  - `routeTo(item)` — fetch OSRM `config.js` (`osrmUrl`), gambar layer rute,
    isi `#routeBox`, pesan error.
  - Event handler terkumpul di bagian `// ---------- Event ----------`:
    `#btnMore`, `#moreClose`, 4 tombol menu, `#btn3d`, `#btnField`,
    `#btnContrib`, `#btnCamera`, `#cameraClose`, `#layerTerrain`, `#cAmbil`,
    `#cTutup`, `#contribClose2`, `#contribCopy`, `#contribForm` submit,
    `#btnLayers/#layerClose`, `#basemap`, `#layerSungai/#layerJalan/#layerBatas`,
    `#btnInfo/#infoClose`, `#btnEmergency/#emergencyClose`, `#fieldNear`,
    `#search` input, `#sort` change, channel SW, dsb.
- **`sw.js`** — cache app shell `CACHE_VERSION = 'peta-kebondalem-v9'`,
  aset di `ASSETS`, `data/*.json` network-first + fallback cache.
- **`config.js`** — `window.PETA_CONFIG` (`githubRepo`, `googleFormUrl`,
  `kontakEmail`, `osrmUrl`); publik, jangan isi rahasia.
- **`README.md`** — dokumentasi fitur & deploy.
- **`CATATAN-ANALISIS.md`** — ringkasan arsitektur & titik tinjau.
- **`skrip/`** — `segarkan-data.mjs` (tolak respons Overpass ber-`remark`),
  `segarkan-lapisan.mjs`, `buat-ikon.py`, `siapkan-deploy.mjs`, `buat-paket.py`.
- **Deploy** — `netlify.toml`, `wrangler.toml`, `_headers`, `.nojekyll`,
  `.github/workflows/pages.yml` (GitHub Pages Actions build `dist/`).

## Yang diminta dari ChatGPT

1. Rancang **lapisan arsitektur interaksi terpusat** (mis. registry aksi +
   helper `jalankanAksi` / `withLoading`) yang:
   - memetakan tiap aksi/tombol ke **pola loading berbeda** (spinner, progress
     bar, pulse, staged text, skeleton, ripple, disable+opacity, dsb.) tanpa
     duplikasi kode;
   - mendukung `disabled`, `aria-busy`, live region, timeout, error, cleanup,
     dan pembatalan (mis. `AbortController` untuk OSRM);
   - mudah ditambah aksi baru dan punya durasi minimum singkat agar animasi
     tidak berkedip, tetap menghormati `prefers-reduced-motion`.
2. Terapkan ke minimal bagian-bagian yang disebut di atas, dengan variasi
   yang jelas antar bagian, **tanpa mengubah hasil/data** dan tanpa merusak
   fitur yang ada.
3. Sertakan CSS pola loading (keyframes, komponen `.loading-*`) dan bila perlu
   markup tambahan di `index.html`; jaga ukuran/tampilan HP 360px.
4. Berikan patch terarah (bukan menulis ulang seluruh `app.js`), daftar file
   yang diubah, dan cara menguji manual + mengingatkan bump `CACHE_VERSION`.
5. Bila ada hal ambigu, tanyakan dulu; jangan mengubah `data/*`.

## Arsitektur motion (cache v11)
- `motion.js` dimuat sebelum `app.js`, mengekspor `window.PKMotion`; `app.js` aman tanpanya.
- Hook: renderList (FLIP, stagger 40ms, exit), renderChips (indikator berpindah, fokus, aria-pressed), render/showRouteBox (rolling numbers), setButtonBusy/showRouteBox (morph), clearRoute (exit), focusItem (kartu ke peta).
- `HTMLDialogElement.showModal/close` dibungkus untuk animasi masuk/keluar semua sheet dan dialog.
- Reduced motion: dicek langsung lewat matchMedia; semua animasi dilewati, dialog tertutup seketika.
- File baru wajib ada di `sw.js`, `skrip/siapkan-deploy.mjs`, `skrip/buat-paket.py`.

## Perapian UI (cache v12)
Blok "Perapian UI v12" di akhir `style.css`: tombol Lainnya di header, target sentuh 44px, chip aktif terisi, peta 40vh di ponsel.

## Tahap 1 (cache v13)
- `data/tambahan.json` dan `data/verifikasi.json` digabung saat muat di `app.js`; `fasilitas.json` tidak diubah.
- Cache: aset dipasang dengan `cache: 'reload'`, halaman dibaca dari versi aktif, hanya cache `peta-kebondalem-*` yang dihapus.
- Aksi pola `skeleton` selalu memakai masukan terbaru; rute baru membatalkan rute yang sedang dihitung.
