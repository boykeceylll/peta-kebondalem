# RESPONSIVE & ACCESSIBILITY REPORT (tahap 05)
Alat: Chromium headless, peta tiruan, data contoh. Bukan perangkat fisik.

## Matriks viewport
| Ukuran | Overflow horizontal | Header | Peta | Status |
|---|---|---|---|---|
| 320×640 | tidak ada | 54px (awal 90) | 260 | PASS |
| 320×640 mode lapangan | tidak ada | 66px (awal 99) | 307 | PASS |
| 360×800 | tidak ada | 51px | 320 | PASS |
| 412×915 | tidak ada | 53px | 366 | PASS |
| 844×390 | tidak ada | 57px | 226 (awal 320) | PASS |
| 768×1024, 1024×768, 1920×1080 | tidak ada | 57px | 594/445/626 | PASS |

## Perbaikan
- Skip link ke daftar; judul `h2` tersembunyi untuk daftar.
- Peta `role="application"` → `region`, agar mode jelajah pembaca layar tidak tertahan (efeknya belum diuji dengan pembaca layar).
- Batas field memakai `#7a8794` (sebelumnya 1,29:1).
- `scroll-padding-bottom` agar fokus tidak tertutup bilah bawah; sheet/dialog memakai `dvh`.
- ≤360px huruf header diperkecil; ≤340px deskripsi hanya untuk pembaca layar.
- Layar lanskap pendek: peta diperpendek.

## Keyboard
| Uji | Status |
|---|---|
| Skip link, lalu fokus pindah ke daftar | PASS |
| Lainnya, Lapisan, Info, Darurat: Enter, fokus masuk, Esc, fokus kembali | PASS |
| Usul/Laporkan: Esc, fokus kembali ke Lainnya | PASS |
| Target ≥44px (tombol, field, select, tautan OSM di luar peta) | PASS |
| Urutan Tab menyeluruh, penanda peta, kamera | NOT TESTED |

## Belum diuji (uji manual)
1. TalkBack: baca header, chip (status ditekan), kartu, dan dialog.
2. HP: sentuh penanda, cubit untuk zoom, putar layar, buka keyboard saat mencari.
3. Aktifkan "kurangi animasi" dan perbesar huruf 200%.
4. MapLibre asli, atribusi di 320px, safe area iPhone, performa pemuatan.

## Performa
Tanpa font atau dependensi baru. Ikon berupa data URI di CSS. Tidak ada pengukuran waktu muat.

## Tidak dikerjakan
Panel samping desktop: mengubah tata letak besar tanpa bisa diuji dengan peta asli.
