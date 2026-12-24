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
- Brand `#1b6fd1`, hover `#155cb0`, pressed `#114a8f` (hover/pressed belum dipakai).
- Latar `#f4f6f8`; surface `#fff`; surface-muted `#f7f9fc`; border `#dde3ea`.
- Teks `#17212b`; muted `#5c6b7a`.
- Success `#176b45`; warning `#8a4b00`; danger `#b42323` di atas `#fff1f1`; focus `#1b6fd1`.
- Font: system-ui stack. Body 15px (17px mode lapangan); h3 16, h2 18, h1 20 (≤420px: 16.5px). Small 0.875rem, caption 0.8rem. Weight 400/600. Line-height 1.45. Baris maks 75 karakter (PROPOSED).
- Spacing: 4, 8, 12, 16, 24, 32. Radius: 9, 12, 16, pill. Border 1px. Shadow 3 tingkat.
- Kontrol minimal 44px; mode lapangan 44–52px. Container 980px.
- Breakpoint: mobile ≤420, sempit ≤640 (tinggi peta), tablet 641–979, desktop ≥980 (PROPOSED).
- Peta: 58vh; ≤640px 40vh, min 260px. Safe area bawah dipakai bilah aksi.

## 4. Komponen (PROPOSED kecuali disebut)
- Header (APPROVED): nama, wilayah (tebal), deskripsi (muted) di kiri; Lainnya di kanan; tidak sticky; target ≤72px di 360px (mode normal). Di ≤420px Lainnya = ikon di atas label.
- Navigasi: Lapisan + Info di atas peta; Lainnya di header; Terdekat + Darurat di bilah bawah (APPROVED, struktur sekarang).
- Tombol: primary (brand, teks putih); secondary (surface, border); tertiary (tanpa border, teks brand); icon-only 44×44 dengan aria-label; destructive (danger). State: hover, pressed, focus 3px (APPROVED), disabled opacity .68, loading spinner (APPROVED).
- Field: 44px, font 16px, label terlihat.
- Chip: pill 44px, aktif = isi brand (APPROVED).
- Kartu fasilitas (APPROVED): kategori, jarak, judul, status, aksi; Rute primary; aksi 2×2 di ≤420px; terpilih = cincin brand.
- Pencarian (APPROVED): ikon kaca pembesar; tombol "Hapus pencarian dan filter" bila ada filter; empty state menjelaskan langkah berikutnya.
- Badge status: teks + gaya garis (utuh/putus/titik), tidak hanya warna (APPROVED).
- Penanda (APPROVED): 24px, area sentuh sekitar 40px, warna kategori + ikon putih; terpilih = cincin gelap; hover lebih terang; fokus 3px.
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
| 2026-12-24 | Breakpoint | PROPOSED | Untuk tahap 05 |

## 10. Checklist
- [ ] Semua komponen memakai token (baru sebagian; lihat FINAL_QA_REPORT.md)
- [ ] Semua state ditentukan di kode
- [ ] Mobile/tablet/desktop diperiksa dengan peta asli
- [x] Target sentuh kontrol di luar peta diperiksa (peta tiruan)
- [x] Data/koordinat tidak berubah
- [ ] Atribusi diperiksa di peta asli
