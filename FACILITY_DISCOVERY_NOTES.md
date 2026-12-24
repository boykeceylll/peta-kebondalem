# FACILITY DISCOVERY NOTES (tahap 04)

## Alur
Ketik (nama, alamat, jenis) atau pilih chip kategori (satu kategori) → daftar dan penanda diperbarui bersama. "Hapus pencarian dan filter" muncul saat ada filter. Urutan: jarak, nama, kategori. Jarak = garis lurus dari pusat atau lokasi pengguna; waktu tempuh hanya muncul bila OSRM berhasil.

## Pemetaan aksi
| Aksi | Fungsi |
|---|---|
| Rute | routeTo |
| Lihat peta | focusItem |
| OSM | tautan openstreetmap.org/directions |
| Laporkan | openingContrib |
| Penanda dibuka/ditutup | selectCard (baru; tanpa menggulir) |

## Matriks uji (Chromium 360/1280px, peta tiruan, data contoh + 4 sekolah)
| Uji | Status |
|---|---|
| Cari, hasil nol, reset: jumlah kartu = penanda | PASS |
| Chip + urut nama; cari + chip | PASS |
| Penanda → kartu tersorot, hilang saat ditutup | PASS |
| Lihat peta → penanda dan kartu yang sama | PASS |
| Laporkan membuka dialog | PASS |
| OSM: alamat tautan benar | PASS (tidak dibuka) |
| Rute gagal tanpa internet menampilkan pesan | PASS |
| Rute berhasil, geolocation, offline, motion.js, MapLibre asli | NOT TESTED |
