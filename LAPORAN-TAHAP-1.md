# Laporan Tahap 1 — 24 Desember 2026

## Kondisi awal
26 fasilitas OSM, cache v12. Pendidikan dan Belanja kosong. Pencarian data radius 3 km, lingkaran di peta 1 km.

## Masalah yang ditemukan
1. Ketik cepat di pencarian: hasil tertinggal (terbukti di v12: "masjid agung" menampilkan 23 kartu).
2. Klik rute kedua saat yang pertama berjalan diabaikan.
3. Cache bisa mencampur versi, dan aktivasi menghapus cache proyek lain di origin yang sama.
4. Status salin laporan hilang dalam sekejap dan diumumkan di luar dialog.
5. Formulir laporan menyimpan isian lama; koordinat tidak divalidasi.
6. Perbedaan radius 3 km dan 1 km tidak dijelaskan.

## Perubahan per file
- `app.js`: gabung data tambahan, status verifikasi, tombol Laporkan per fasilitas, alur Google Form, validasi, perbaikan 1, 2, 4, 5.
- `index.html`: keterangan cakupan, jenis perubahan, tombol Google Form, status dialog.
- `style.css`: lencana status (teks + simbol + gaya garis).
- `sw.js`: perbaikan cache, dua file data baru, v13.
- `data/tambahan.json`, `data/verifikasi.json` (baru). File data lama tidak diubah.
- `skrip/audit-data.mjs`, `skrip/catatan-survei.md` (baru).
- `config.js` (komentar), `README.md`, `CATATAN-CHATGPT.md`, `DATA-AUDIT.md`.

## Data ditambahkan
4 sekolah dari Data Referensi Kemendikdasmen (SD Negeri 3 Kebondalem, SMP Negeri 1 Kendal, SD Karakter Nur Syahad, SMA Trisula Kendal).
Dibaca dari cuplikan hasil pencarian karena halaman resminya tidak bisa dibuka langsung. Status: perlu diperiksa.

## Data belum terverifikasi
26 entri OSM (belum) dan 4 sekolah (perlu diperiksa). Tidak ada yang berstatus terverifikasi.

## Hasil pengujian (Chromium, layar 360px, pustaka peta tiruan, OSRM tiruan)
Lolos: pembaruan v12 ke v13, 30 penanda, pencarian, filter, urutan, popup berstatus, laporan
(terisi otomatis, validasi, belum aktif, tautan form, salin), rute, ganti layer, offline, tanpa error JavaScript.

## Keterbatasan
- Belum diuji dengan MapLibre asli, tile, server OSRM asli, Android fisik, atau pembaca layar.
- `vendor/` tidak ada di ZIP.
- Google Form belum bisa diisi otomatis; pengguna menempel laporan yang disalin.
- Versi baru biasanya terlihat pada muat ulang kedua.

## Rekomendasi Tahap 2
1. Isi `googleFormUrl`.
2. Survei lapangan sesuai `DATA-AUDIT.md`, lalu naikkan status yang sudah dicek.
3. Isi otomatis Google Form lewat parameter `entry.*`.
4. Gambar juga lingkaran cakupan data 3 km.
