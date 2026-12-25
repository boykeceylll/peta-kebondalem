# Penilaian tampilan Tahap 3C

Skala 0-4 per heuristik Nielsen. Dinilai dari kode dan hitungan data, bukan dari
layar, karena Chromium tidak berjalan di lingkungan pengembangan.

## Nilai awal (commit 92efeb7): 25/40

| # | Heuristik | Nilai | Bukti |
|---|---|---|---|
| 1 | Status sistem | 3 | Status kirim, GPS, dan rute jelas. Pegangan panel selalu "Lihat daftar", juga di tab Siaga. |
| 2 | Bahasa sehari-hari | 2 | "HLS", "MJPEG", "URL", "data/kamera.json" di `app.js`; "4 node berdekatan" di `data/risiko.json`. |
| 3 | Kendali pengguna | 3 | Ada Batal, Ubah, Hapus filter. Fokus bisa hilang setelah dialog ditutup. |
| 4 | Konsistensi | 2 | 15 ukuran huruf di `style.css`. "Belum terverifikasi" dan "Belum diverifikasi" bergantian. |
| 5 | Pencegahan salah | 3 | Titik di luar wilayah ditolak, isian dipertahankan. |
| 6 | Mudah dikenali | 2 | Penanda "B" dan "S" harus dihafal. |
| 7 | Fleksibel | 2 | Cari "polisi" dan "sekolah" hasilnya 0, padahal datanya ada. |
| 8 | Ringkas | 2 | Penanda bertumpuk, banyak garis tepi, peringatan berulang. |
| 9 | Pemulihan galat | 3 | Pesan umumnya jelas; istilah "Turnstile" dan "JSON" dari server bisa tampil. |
| 10 | Bantuan | 3 | Tab Info berisi jawaban per tugas. |

### Masalah

P0: tidak ditemukan.

P1:

1. Pencarian hanya mencocokkan nama, alamat, dan jenis berbahasa Inggris.
2. Perkiraan layar 360 px: 17 dari 21 penanda awal bertumpuk (jarak di bawah 24 px).
3. Penanda B dan S tidak menjelaskan artinya.
4. Dialog yang dibuka dari "Lainnya" tidak mengembalikan fokus ke tombol asal.
5. Fokus bisa tertutup kepala panel atau bilah bawah.
6. Istilah teknis tampil ke warga; tombol zoom peta berlabel Inggris.
7. Belum ada bahasa Inggris untuk pendatang.
8. Huruf memakai `px`; zoom 200% berisiko memakan layar.

P2:

- Popup titik pantau memuat sampai tiga peringatan serupa.
- Atribusi OpenStreetMap untuk garis jalan dan sungai hilang di mode Satelit.
