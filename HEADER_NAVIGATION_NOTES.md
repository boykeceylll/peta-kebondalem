# HEADER & NAVIGATION NOTES (tahap 02)

## Struktur final
- Header: identitas + Lainnya → Tampilan 3D/2D, Mode lapangan, Usul / Laporkan, Kamera publik.
- Atas peta: Lapisan, Info.
- Bilah bawah: Terdekat, Darurat.

## Pemetaan lama → baru
Semua ID, label, dan aksi sama. Hanya `#btnMore` yang pindah: dari `.card > .topbar` ke dalam `<header class="app-header">`. Catatan lokasi/offline pindah ke `.header-status`.

## Aksesibilitas
- Ikon dekoratif (CSS mask); nama tombol tetap dari teks yang terlihat.
- Tombol native (bisa keyboard dan sentuh), target ≥44px, focus ring 3px, `aria-haspopup`/`aria-controls` lama dipertahankan.
- Belum diuji: urutan Tab menyeluruh, pembaca layar, mode warna paksa (forced colors).

## Di luar lingkup
Ikon emoji penanda kamera sudah diganti di tahap 03.
