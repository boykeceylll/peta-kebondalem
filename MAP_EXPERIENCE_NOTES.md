# MAP EXPERIENCE NOTES (tahap 03)

## Keputusan
- Penanda: ikon per id kategori (ibadah, pendidikan, kesehatan, olahraga, pemerintahan, darurat, transportasi, belanja), jadi warna bukan satu-satunya pembeda. Kategori lain tampil sebagai titik warna. Nama dan kategori menjadi aria-label.
- Kamera: emoji diganti ikon CSS.
- Popup: isi tidak diubah; gaya, tinggi, dan tombol tutup diperbaiki.
- Kontrol, lapisan, sheet: struktur dipertahankan. Overlay loading diturunkan agar tidak menutupi Lapisan/Info.
- Clustering: tidak diterapkan. Hanya sekitar 30 titik; kepadatan belum bisa diukur karena `fasilitas.json` tidak tersedia. Tinjau ulang dengan data lengkap.
- Atribusi: konfigurasi `compact: false` tidak diubah.
- Pusat, zoom, koordinat, urutan lapisan: tidak diubah.

## Hasil uji
Chromium 360/1280px dengan peta tiruan dan data contoh.

| Fitur | Status |
|---|---|
| Penanda dibuat, ikon tampil, aria-label | PASS |
| Klik: popup buka/tutup, status terpilih | PASS (tiruan) |
| Tanpa error JavaScript | PASS |
| MapLibre asli, tile, atribusi, zoom, pan, resize, keyboard penanda | NOT TESTED |
| Ikon kamera, lapisan, sungai, jalan, batas, terrain/3D, mode lapangan di peta | NOT TESTED |
| Offline, tile gagal, rute | NOT TESTED |

## Terbuka
- Kontras ikon putih terhadap warna kategori asli belum diperiksa.
- Area sentuh bisa saling tumpang pada titik yang sangat rapat.
