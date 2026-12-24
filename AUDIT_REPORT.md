# AUDIT REPORT — Redesign 01 (24 Desember 2026)
Sumber: ZIP patch Tahap 1. **Tidak tersedia, belum bisa diverifikasi:** `motion.js`, `manifest.webmanifest`, `icons/`, `vendor/maplibre/`, `data/fasilitas.json`, `data/sungai.geojson`, `data/jalan-utama.geojson`, `data/batas-perkiraan.geojson`, `data/kamera.json`.

## Inventaris
| File | Ukuran awal | Peran |
|---|---|---|
| index.html | 10,9 KB | Entry; memuat maplibre, config.js, motion.js, app.js |
| app.js | 58 KB | Peta, daftar, filter, rute, laporan, kamera |
| style.css | 18 KB | Seluruh gaya |
| sw.js | 3,5 KB | Cache/offline |
| config.js | 0,7 KB | GitHub repo, Google Form, email, OSRM |
| data/tambahan.json, verifikasi.json | 2,9 KB | Entri resmi dan status |
| skrip/, *.md | — | Audit data dan dokumentasi |

Penyimpanan: localStorage (mode lapangan). Geocoding: tidak ditemukan. Layanan luar: OpenFreeMap, Esri, AWS Terrain, OSRM, OpenStreetMap, YouTube-nocookie, GitHub.

## Matriks fitur (fungsi di app.js)
Status awal: "lulus T1" = dilaporkan lulus di Tahap 1 dengan peta tiruan, tidak diuji ulang.

| Fitur | Lokasi UI | Fungsi/elemen | Status | Risiko |
|---|---|---|---|---|
| Penanda + popup | Peta | createMarker, popupHtml | lulus T1 | Sedang |
| Pencarian, urutan, chip | Panel daftar | visibleItems, renderChips | lulus T1 | Sedang |
| Daftar + aksi | Panel daftar | renderList, focusItem | lulus T1 | Tinggi (motion.js) |
| Rute | Kartu, #routeBox | routeTo, clearRoute | lulus T1 (tiruan) | Sedang |
| Laporan per fasilitas/usul | Kartu, Lainnya | openingContrib, buildReport | lulus T1; form kosong | Sedang |
| Ganti peta dasar, overlay | Lapisan | setBasemap, ensureOverlays | ganti layer lulus T1 | Tinggi |
| Terrain | Lapisan | enableTerrain | belum diuji | Tinggi |
| 3D | Lainnya | set3D | belum diuji | Tinggi |
| Mode lapangan | Lainnya | applyFieldMode | belum diuji | Rendah |
| Terdekat | Bilah bawah | locate | belum diuji | Sedang |
| Darurat 112/110/113/119 | Bilah bawah | #emergencySheet | belum diuji | Rendah |
| Kamera publik | Lainnya | openCameraDialog | belum diuji | Rendah |
| Info dan cakupan | Info | #infoDialog | belum diuji | Rendah |
| Offline/cache | Catatan, SW | updateOnline, sw.js | lulus T1 | Tinggi |

## Temuan UX
1. Sedang: header 87px di 360px karena `padding-right:100px` membuat judul membungkus.
2. Sedang: tombol Lainnya diposisikan absolut lewat `:has`; rapuh.
3. Diperbaiki: tombol Tutup sheet 35px → 44px; kontras teks Darurat 4,18 → 5,96.
4. Rendah: border field 1,29:1, batas kontrol kurang terlihat.
5. Rendah: belum ada state hover/pressed yang seragam; kontrol tanpa set ikon.
6. Rendah: tidak ada tema gelap (opsi "Gelap" hanya peta dasar).

## Temuan teknis
- Aturan CSS bertumpuk (blok "v12" menimpa aturan awal: h1, .chip, .item h3).
- Selector rapuh: `.chips .chip:first-child.active ~ .chip.active`, `:has(> .topbar > #btnMore)`.
- `.topbar button` di ≤420px ikut mengenai tombol Lainnya.
- Banyak warna masih hardcoded; `#1b6fd1` juga ada di app.js.
- `#map` memakai `role="application"`; perlu uji pembaca layar.
- Path relatif, cocok untuk subpath. Performa belum diukur.

## Urutan rekomendasi
02 header/navigasi (temuan 1, 2, 5) → 03 peta → 04 pencarian/kartu → 05 responsif/aksesibilitas (4) → 06 QA dengan proyek penuh.
