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

## Nilai akhir: 30/40

Dinilai dengan cara yang sama: dari kode, hitungan, dan uji jsdom. Belum dilihat di HP.

| # | Heuristik | Awal | Akhir | Alasan |
|---|---|---|---|---|
| 1 | Status sistem | 3 | 3 | Pegangan panel sudah netral; kemajuan rute dan GPS masih berupa teks umum. |
| 2 | Bahasa sehari-hari | 2 | 3 | Istilah teknis hilang. "Indikatif" dan "Mode lapangan" masih perlu dipahami. |
| 3 | Kendali pengguna | 3 | 3 | Escape dan Kembali berfungsi. Laporan yang sudah terkirim belum bisa ditarik. |
| 4 | Konsistensi | 2 | 3 | Satu skala huruf, satu istilah status. Kartu kamera masih bergaya sendiri. |
| 5 | Pencegahan salah | 3 | 3 | Tidak berubah. |
| 6 | Mudah dikenali | 2 | 3 | Ikon dan legenda menggantikan huruf B dan S. |
| 7 | Fleksibel | 2 | 3 | Padanan kata, dua bahasa. Salah ketik belum ditoleransi. |
| 8 | Ringkas | 2 | 3 | Penanda dikelompokkan, satu peringatan per popup. Daftar 40 kartu masih panjang. |
| 9 | Pemulihan galat | 3 | 3 | Pesan server disaring; belum menunjuk kolom yang salah. |
| 10 | Bantuan | 3 | 3 | Tidak berubah. |

P0: tidak ada. P1: kedelapan masalah sudah ditangani di kode; nomor 2, 5, dan 8 baru
bisa dipastikan lewat daftar cek di bawah.

## Daftar cek di HP

Ulangi untuk Indonesia dan English.

1. Buka situs dua kali agar versi baru (cache v38) terpakai.
2. Header: judul satu baris, tombol "Lainnya" tidak terpotong.
3. Peta awal: penanda bergabung dengan angka. Ketuk angka: peta membesar dan terpecah.
4. Ketuk kartu fasilitas: penandanya tampil dan keterangannya terbuka.
5. "Legenda" bisa dibuka dan ditutup; tidak menutupi tombol zoom.
6. Tulisan OpenFreeMap, OpenMapTiles, dan OpenStreetMap terlihat. Pilih Satelit: OpenStreetMap tetap tertulis.
7. Cari "polisi", "sekolah", "bensin", "hospital".
8. Lainnya > English: halaman dimuat ulang; tutup dan buka lagi, bahasanya tetap.
9. Isi laporan sampai langkah 3, tekan Kembali di HP: form tertutup, situs tetap terbuka, isian masih ada.
10. Pilih di peta, tekan Kembali: kembali ke form.
11. Mode lapangan: tombol bawah tidak terpotong, terutama "Emergency".
12. Perbesar huruf browser ke 200%: isi masih terbaca dan bisa digulir.
13. Lebar 768 dan 980 px (tablet atau HP mendatar) dan 1440 px (komputer): tidak ada geser samping.
14. Matikan internet: daftar tetap tampil dalam bahasa pilihan.
