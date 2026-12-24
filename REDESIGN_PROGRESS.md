# REDESIGN PROGRESS

Checkpoint: 24 Desember 2026 (rolling: ganti isinya, jangan ditumpuk)

## Status
- Tahap terakhir: Redesign 06, QA pada patch.
- Tahap berikutnya: verifikasi manual di situs asli, lalu QA ulang proyek penuh.
- Status: enam tahap dikerjakan; rilis belum terverifikasi dan belum ada bukti sudah di-deploy.
- Baseline ZIP: `PETA_KEBONDALEM_REDESIGNED_FINAL_PATCH.zip` (patch di atas `peta-lengkap.zip` v12, mencakup Tahap 1 dan 01–06).

## Hasil terakhir
- Perubahan: uji QA; versi cache pada dokumen disamakan; laporan dan changelog.
- File berubah: `README.md`, `CATATAN-CHATGPT.md`, `HEADER_NAVIGATION_NOTES.md`, `REDESIGN_PROGRESS.md`, `FINAL_QA_REPORT.md` dan `CHANGELOG_REDESIGN.md` (baru). Kode tidak diubah.

## Kondisi fitur
Rincian di `FINAL_QA_REPORT.md`.
- PASS (server lokal, peta tiruan): pembaruan cache ke v18, offline, subpath, pencarian/filter/penanda, laporan, mode lapangan, darurat (tautan).
- NOT TESTED: MapLibre/tile asli, atribusi, rute berhasil, geolocation, 3D, terrain, lapisan di peta, motion.js, pembaca layar, Android, deploy.

## Masalah tersisa
- Bug: tidak ada bug fungsi terbuka yang terbukti.
- Risiko: `motion.js` bergantung pada `#list > .item` dan `.item-head`; versi baru tampil pada muat ulang kedua; area sentuh penanda bisa tumpang.
- Tertunda: audit file yang hilang; rapikan warna hardcoded; isi `googleFormUrl`; survei lapangan (26 OSM belum, 4 sekolah perlu diperiksa); Belanja kosong; cek koordinat SMA Trisula dan SMPN 1 Kendal; clustering.

## Keputusan teknis aktif
- Library: MapLibre GL JS 5.24.2 lokal, OSRM, vanilla JS tanpa build.
- Struktur: `fasilitas.json` dari skrip OSM; entri resmi `tambahan.json`; status `verifikasi.json` ("terverifikasi" wajib sumber dan tanggal).
- Cakupan: data 3 km, lingkaran 1 km; bukan batas administratif.
- Design system: `DESIGN_SYSTEM.md`. Ikon tombol lewat CSS karena JS memakai textContent.
- Batasan: `data/` dan koordinat read-only; fitur dan atribusi dipertahankan; statis di subpath GitHub Pages; tanpa secret.

## Instruksi melanjutkan
1. Ikuti langkah publikasi di `FINAL_QA_REPORT.md`.
2. Bila ada masalah, unggah ZIP proyek penuh, checkpoint ini, `DESIGN_SYSTEM.md`, laporan QA, dan tangkapan layar.
