# DESIGN_SYSTEM.md — Peta Fasilitas Umum Kebondalem
Sumber kebenaran visual lintas tahap. APPROVED = sudah ada di kode; PROPOSED = belum diterapkan atau belum disetujui.

## 1. Identitas
- Nama: Peta Fasilitas Umum Kebondalem. Konteks: Kelurahan Kebondalem, Kec. Kendal, Kab. Kendal.
- Deskripsi: "Peta fasilitas umum Kebondalem dan sekitarnya."
- Audiens (PROPOSED): warga dan pendatang. Tujuan: menemukan fasilitas, rute, nomor darurat, melaporkan data.
- Prinsip: jelas, tepercaya, cepat dipahami, map-first, mobile-first.

## 2. Arah visual
Premium Modern Civic-Tech: putih sebagai permukaan, biru untuk aksi, abu-abu untuk struktur. Hindari gradient, glassmorphism, bayangan berat, aksen berlebih.

## 3. Tokens (APPROVED, di `:root` style.css)
- Latar `#F3F7F6`; permukaan `#FFFFFF`; teks `#102A33`; utama `#0B5E7A`; aman/terverifikasi `#2F7D4F`; darurat `#B3261E`.
- Turunan (hover, latar info/sukses/bahaya, garis) ada di blok "Turunan". Semua pasangan teks/latar >= 4,5:1.
- Font: Plus Jakarta Sans lokal, cadangan system-ui. Satu skala dalam `rem`: 14 (keterangan), 16 (isi), 18 (judul kartu), 22 (judul panel dan halaman), 28 (nomor darurat). Tebal 400/600/700. Mode lapangan memperbesar seluruh skala lewat ukuran huruf `html`.
- Kontrol minimal 44px. Breakpoint tata letak: 1024px (daftar 380px + peta).
- Peta HP: 55dvh, min 220px, menempel di atas; daftar bergeser di atasnya.
- Pola latar: `icons/pola-latar.svg`, opacity 0,05.
- Gerakan: hanya umpan balik tombol, panel, dan indikator memuat.

## 4. Komponen (PROPOSED kecuali disebut)
- Header (APPROVED): nama, wilayah (tebal), deskripsi (muted) di kiri; Lainnya di kanan; tidak sticky; target ≤72px di 360px (mode normal). Di ≤420px Lainnya = ikon di atas label.
- Navigasi: Lapisan + Info di atas peta; Lainnya di header; Terdekat + Laporkan + Darurat di bilah bawah (APPROVED, struktur sekarang).
- Tombol: primary (brand, teks putih); secondary (surface, border); tertiary (tanpa border, teks brand); icon-only 44×44 dengan aria-label; destructive (danger). State: hover, pressed, focus 3px (APPROVED), disabled opacity .68, loading spinner (APPROVED).
- Field: 44px, font 16px, label terlihat.
- Chip: pill 44px, aktif = isi brand (APPROVED).
- Kartu fasilitas (APPROVED): kategori, jarak, judul, status, aksi; Rute primary; aksi 2×2 di ≤420px; terpilih = cincin brand.
- Pencarian (APPROVED): ikon kaca pembesar; tombol "Hapus pencarian dan filter" bila ada filter; empty state menjelaskan langkah berikutnya.
- Badge status: teks + gaya garis (utuh/putus/titik), tidak hanya warna (APPROVED).
- Penanda: 28px, area sentuh 44px, warna kategori + ikon putih; kelompok (cluster) 44px berisi jumlah, laporan warga dikelompokkan terpisah; terpilih = cincin gelap; fokus 3px.
- Popup (APPROVED): radius 10, tinggi maks 220px dengan gulir, tombol tutup 36px; kontrol peta 44px.
- Sheet/dialog: radius 16/14, tombol Tutup 44px, Esc menutup.
- Tooltip: hanya pelengkap, tidak memuat informasi wajib.
- Empty/loading/error/offline: jelaskan keadaan dan langkah berikutnya.

## 5. Ikon
SVG 24-grid sebagai CSS mask `::before`, 20px, stroke 2px, warna currentColor (APPROVED untuk navigasi). Aman terhadap `textContent`; saat loading diganti spinner. Label teks selalu tampil. Tanpa library tambahan dan tanpa emoji sebagai ikon kontrol.

## 6. Peta dan data
MapLibre GL JS 5.24.2 lokal. Tile: OpenFreeMap (liberty, positron, dark), Esri World Imagery, AWS Terrain Tiles; rute OSRM. Atribusi wajib tetap terlihat. Tanpa clustering (30 titik; tinjau di tahap 03). `data/` dan koordinat read-only.

## 7. Aksesibilitas
Kontras teks ≥4,5:1; target sentuh ≥44px; semantic HTML; status lewat `aria-live`; hormati reduced motion.

Tahap 05 (APPROVED): batas field `--color-border-control` #7a8794; skip link; ≤360px h1 15px; ≤340px deskripsi khusus pembaca layar; lanskap ≤500px peta 58vh, min 180px.

## 8. Implementasi
Vanilla JS/CSS tanpa build. Jangan ubah ID di index.html, `#list > .item`, `.item-head`. Tanpa dependensi eksternal baru. Path relatif (subpath GitHub Pages). Naikkan `CACHE_VERSION` tiap perubahan file situs.

## 9. Keputusan
| Tanggal | Keputusan | Status | Alasan |
|---|---|---|---|
| 2026-12-24 | Token warna dengan alias lama | APPROVED | Tidak memutus CSS lama |
| 2026-12-24 | Danger #d93838 → #b42323 | APPROVED | Kontras 4,18 → 5,96 |
| 2026-12-24 | Ikon CSS mask (mengganti usulan SVG inline) | APPROVED | JS menimpa isi tombol dengan textContent |
| 2026-12-26 | Palet, huruf, dan tata letak baru (menggantikan ukuran lama di bagian 4 dan 7) | APPROVED | Permintaan pemilik |
| 2026-12-24 | Breakpoint | PROPOSED | Untuk tahap 05 |

## 10. Checklist
- [ ] Semua komponen memakai token (baru sebagian; lihat FINAL_QA_REPORT.md)
- [ ] Semua state ditentukan di kode
- [ ] Mobile/tablet/desktop diperiksa dengan peta asli
- [x] Target sentuh kontrol di luar peta diperiksa (peta tiruan)
- [x] Data/koordinat tidak berubah
- [ ] Atribusi diperiksa di peta asli
