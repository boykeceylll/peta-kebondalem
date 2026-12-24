# FINAL QA REPORT — 24 Desember 2026
**Kesimpulan: belum layak disebut final rilis.** QA dilakukan pada patch, bukan proyek penuh. File yang tidak tersedia diganti tiruan sementara (tidak ikut paket): motion.js, manifest, ikon, MapLibre, fasilitas.json, kamera.json, geojson.
Lingkungan: Chromium headless, server lokal di subpath `/peta-kebondalem/`, data contoh + 4 sekolah.

## Fitur dan regresi
| Fitur | Status |
|---|---|
| Pembaruan cache v13 → v18 (muat ulang dua kali) | PASS |
| Buka ulang offline: halaman, daftar, catatan offline | PASS |
| Cari, filter, urut, reset, sinkron penanda | PASS (tahap 04/05) |
| Popup, sorotan penanda dan kartu | PASS (peta tiruan) |
| Rute gagal menampilkan pesan | PASS (tahap 05) |
| Rute berhasil (OSRM) | NOT TESTED |
| Mode lapangan bertahan setelah muat ulang | PASS |
| Usul/laporan: isi, buat teks | PASS |
| Salin laporan, Google Form, GitHub, email | NOT TESTED |
| Dialog kamera tanpa data | PASS |
| Tautan darurat 112/110/113/119 | PASS (panggilan tidak diuji) |
| Panel lapisan diubah tanpa error | PASS (efek di peta NOT TESTED) |
| OSM: alamat tautan | PASS (tidak dibuka) |
| 3D, terrain, geolocation, animasi motion.js | NOT TESTED |
| Error JavaScript selama uji | PASS (tidak ada) |

## Integritas
- `data/tambahan.json` dan `verifikasi.json` identik (SHA-256) dengan baseline: PASS. File data lain: NOT TESTED (tidak ada di patch; patch tidak menimpanya).
- Sintaks JS dan JSON: PASS. Pencarian pola rahasia sederhana: tidak ada temuan.

## GitHub Pages
Path relatif dan subpath lokal tanpa 404: PASS (dengan file tiruan). Deploy asli: NOT TESTED.

## Performa (ukuran file, byte; awal → akhir)
index.html 10875 → 11253; app.js 58201 → 59973; style.css 18077 → 31019. Waktu muat, jumlah request dengan peta asli, layout shift: NOT TESTED.

## Konsistensi dan aksesibilitas
- Token dipakai pada komponen baru; warna hardcoded lama masih ada (konsistensi penuh: FAIL).
- Keyboard dialog, skip link, target ≥44px, 320–1920px tanpa overflow: PASS (tahap 05).
- Pembaca layar, huruf 200%, kontras badge dan ikon kategori asli, reduced motion: NOT TESTED.
- Atribusi di peta asli: NOT TESTED (konfigurasinya tidak diubah).

## Known issues
- `googleFormUrl` kosong, jadi layanan laporan belum aktif.
- Data: 26 entri OSM belum diverifikasi, 4 sekolah perlu diperiksa, Belanja kosong, koordinat SMA Trisula dan SMPN 1 Kendal perlu dicek.
- Area sentuh penanda rapat bisa tumpang; clustering belum dievaluasi.

## Publikasi dan verifikasi manual
1. Cadangkan proyek, lalu salin isi patch di atas `peta-lengkap.zip` (timpa file bernama sama; jangan hapus file lain).
2. Commit, push, tunggu GitHub Pages, buka di HP, muat ulang dua kali.
3. Cek: peta dan atribusi tampil; ketuk penanda; ganti setiap lapisan; 3D dan terrain; Terdekat; Rute; cari dan filter; mode lapangan; mode pesawat lalu buka ulang.
4. Bila rusak, kembalikan commit sebelumnya dan naikkan `CACHE_VERSION` (mis. v19).
