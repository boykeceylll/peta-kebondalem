# Peta Kecamatan Kendal

Website peta statis (gratis, publik) untuk **20 kelurahan di Kecamatan Kendal,
Kabupaten Kendal, Jawa Tengah** dan sekitarnya,
dengan tampilan 2D/3D, rute, multi-layer, kontribusi warga, PWA offline, mode
lapangan, dan laporan warga near-realtime. Frontend tetap statis (bisa di
GitHub Pages/Netlify/Cloudflare Pages); backend opsionalnya memakai **Cloudflare
Workers Free + D1 Free** untuk menyimpan laporan warga sementara (Fase 2).

- Peta: **MapLibre GL JS 5.24.2** (vendor lokal di `vendor/maplibre/`).
- Peta cadangan 2D: **Leaflet 1.9.4** (`vendor/leaflet/`) lewat `peta2d.js`, dipakai
  otomatis bila browser tidak mendukung WebGL. Tile jalan dari OpenStreetMap,
  satelit dari Esri. Tidak ada 3D, terrain, peta Terang/Gelap, atau kartu
  pratinjau CCTV. Bila Leaflet juga gagal, daftar, menu, dan form tetap berjalan.
- Peta dasar: **OpenFreeMap** (Jalan `liberty`, Terang `positron`, Gelap `dark`;
  gratis tanpa API key) dan **Esri World Imagery** (satelit, dengan atribusi).
- Data fasilitas: **OpenStreetMap** via Overpass API (© OpenStreetMap contributors, ODbL 1.0).
- Rute: **OSRM** (default server demo publik `router.project-osrm.org`).

## Fitur

1. **Peta dasar**: Jalan, Satelit, Terang, Gelap (pilihan di tombol "Lapisan"
   di atas peta).
2. **Rute**: tombol "Rute" di tiap fasilitas menghitung jarak & perkiraan waktu
   tempuh kendaraan dari lokasi Anda (tekan "Terdekat" di bilah bawah dulu) atau
   dari pusat kecamatan, lalu menggambar garis rute di peta.
3. **Multi-layer**: kontrol lapisan dibuka lewat tombol **Lapisan** di atas peta;
   teks bantuan ada di tab **Info**. Atribusi © OpenStreetMap contributors
   selalu terlihat di pojok peta.
   - Sungai (110 garis) & jalan utama (83 garis) dari OSM — bisa dimatikan/dinyalakan.
   - Lingkaran 1 km Kebondalem dan zona genangan 150 m: perkiraan, mati secara bawaan.
   - Layer tematik = filter kategori fasilitas (kesehatan, pendidikan, ibadah, dll.).
4. **Lapor kejadian** (tombol **Laporkan**): tiga langkah, yaitu pilih kejadian,
   tentukan lokasi, lalu kirim. **Koreksi data peta** (menu **Lainnya** atau menu
   titik tiga di kartu) khusus untuk usul fasilitas baru atau data yang salah.
   Bila server gagal dihubungi, isian tetap ada dan teksnya bisa disalin.
5. **PWA/offline**: bisa di-install ke Home Screen (manifest + ikon), service
   worker menyimpan halaman & data JSON/GeoJSON di cache. Saat offline, daftar
   fasilitas tetap muncul; peta/tile/rute tetap butuh internet.
6. **Terdekat, Laporkan, Darurat**: menempel di bawah layar pada HP, dan di atas
   panel kiri mulai lebar 900 px. **Darurat** membuka nomor 112/110/113/119.
   Mode lapangan (menu **Lainnya**) memperbesar huruf dan tombol.
7. Fitur sebelumnya: pencarian, filter kategori, urutan, penanda berwarna,
   tombol darurat, tautan rute ke OpenStreetMap, tampilan 3D bangunan.
   Chip kategori tampil dalam satu baris dan digeser horizontal (swipe).
   Ketuk chip = hanya kategori itu yang tampil; **Semua** = reset ke semua.
   Jam buka format OpenStreetMap diterjemahkan saat tampil (mis.
   `Mo-Fr 08:00-17:00` → `Sen–Jum, 08.00–17.00`, `24/7` → `Buka 24 jam`).
   Kartu fasilitas dibuat ringkas: kategori & jarak satu baris, teks kecil,
   tombol **Rute** jadi tombol utama, disusul "Lihat peta" & tautan OSM.
   Pada layar ≤420px: menu atas satu kolom penuh, pencarian & urutan satu baris penuh,
   daftar satu kolom.
8. **Terrain bukit 3D**: checkbox "Terrain bukit (3D)" menambahkan DEM gratis
   (AWS Terrain Tiles, encoding terrarium, tanpa API key), hillshade, dan
   `map.setTerrain` (pengangkatan 1,5×); otomatis menyalakan mode 3D.
9. **Kamera publik resmi**: menu "Lainnya" → "Kamera publik" menampilkan kamera
   resmi dari `data/kamera.json` (Kab. Kendal & Kota Semarang: MJPEG, snapshot,
   HLS, YouTube, gambar, atau tautan). Saat zoom dekat, kartu pratinjau
   fixed-pixel tampil di titik kamera dan bisa diklik untuk menonton. Stream
   juga dimuat lewat tombol "Tonton siaran", dengan filter wilayah, pemutar HLS
   lokal (`vendor/hls/`), dan penyaring kamera di menu Lapisan.
10. **Tab Siaga**: **Laporan** (laporan warga aktif, bisa disaring per kelurahan),
    **Risiko** (angka tingkat kabupaten dari **InaRISK BNPB**), dan **Titik
    pantau** (B = rawan genangan, S = simpang lampu merah, + = fasilitas
    darurat). Data risiko statis dan indikatif, bukan kondisi terkini.
11. **Batas 20 kelurahan** dari Badan Informasi Geospasial: tombol **Batas
    kelurahan** di atas peta atau menu **Lapisan** (default mati). Poligon yang
    sama dipakai untuk filter **Kelurahan** dan nama kelurahan pada laporan.
12. **Laporan warga near-realtime — Fase 2 (`backend/`)**: laporan warga tampil
    di peta sebagai penanda oranye (baru/belum diverifikasi) atau hijau
    (terverifikasi admin), dengan popup berisi status, jenis laporan, waktu,
    masa berlaku, sumber, dan disclaimer darurat. Daftar laporan aktif juga
    tampil di tab **Siaga**.
    - Frontend melakukan **polling 25 detik** ke `GET /api/laporan` **hanya
      saat tab terlihat**; timer dihentikan saat tab tersembunyi dan refresh
      dilakukan saat tab kembali terlihat/fokus setelah data basi (>20 detik).
    - Backend **Cloudflare Workers Free + D1 Free** (`backend/src/index.js`,
      `backend/schema.sql`, `backend/wrangler.toml`): validasi ketat, batas
      koordinat Kecamatan Kendal, rate limit per hash IP (IP mentah tidak
      disimpan), CORS hanya origin terdaftar, Turnstile opsional/wajib saat
      secret diisi, masa tampil per kategori kejadian (48 jam untuk usul/koreksi),
      moderasi admin via `PATCH /api/laporan/:id`, dan cron pembersihan harian.
    - Status awal selalu `baru` dengan label **"Laporan warga · belum
      diverifikasi"**; admin dapat mengubah ke `terverifikasi`, `ditolak`,
      `kedaluwarsa`, atau `baru`. Laporan ditolak/kedaluwarsa tidak dikembalikan
      endpoint publik. Kontak, IP mentah, dan `ip_hash` tidak pernah dikirim ke
      publik.
    - Laporan warga **belum tentu benar**, bukan peringatan resmi, dan **bukan
      layanan darurat**; hubungi 112/110/113/119 dan jangan mendekati lokasi
      bahaya. Tanpa `laporanApiUrl` di `config.js`, fitur backend tidak aktif dan
      formulir memakai alur lama.

## Tampilan

- Warna, huruf, dan ukuran ada di variabel CSS `:root` (`style.css`).
- Huruf **Plus Jakarta Sans** disimpan lokal di `fonts/` (SIL OFL 1.1, lihat
  `fonts/LICENSE`) dengan cadangan `system-ui`.
- Latar halaman `icons/pola-latar.svg` dibuat dari data jalan utama dan sungai:
  `node skrip/buat-pola.mjs`. Kepekatannya 5%, diatur di `body::before`.
- HP: peta 55% tinggi layar menempel di atas, daftar bergeser di atasnya.
  Mulai 900 px: panel 360 px di kiri (Daftar, Siaga, Info), peta mengisi sisanya.

## Menjalankan lokal

```bash
cd ~/peta-kebondalem
python -m http.server 8080 --bind 127.0.0.1
# buka http://127.0.0.1:8080
```

Gunakan `localhost`/HTTPS agar geolocation dan service worker (PWA) aktif.

Jika **Terdekat** gagal mengambil lokasi: pastikan situs dibuka lewat `https://`
(atau `localhost`), izin Lokasi untuk situs diizinkan di browser, dan GPS/Lokasi
HP aktif. Aplikasi mencoba GPS presisi tinggi (12 detik) lalu fallback ke
perkiraan lokasi jaringan; pesan kegagalan ditampilkan sesuai kode error
(izin ditolak / lokasi tidak tersedia / waktu habis).

## Konfigurasi (`config.js`)

```js
window.PETA_CONFIG = {
  githubRepo: '',      // mis. 'username/peta-kebondalem' -> laporan jadi GitHub Issue
  googleFormUrl: '',   // opsional: URL Google Form
  kontakEmail: '',     // opsional: email pengelola (mailto)
  laporanApiUrl: '',   // opsional (Fase 2): URL Cloudflare Worker laporan warga
  turnstileSiteKey: '',// opsional: sitekey publik Turnstile (bukan secret)
  osrmUrl: 'https://router.project-osrm.org',
};
```

- `laporanApiUrl` terisi: formulir mengirim laporan ke backend Worker + D1;
  jika kosong/gagal, alur fallback lama tetap dipakai.
- `turnstileSiteKey` terisi (bersamaan dengan `laporanApiUrl`): widget Turnstile
  dimuat dari Cloudflare sebelum laporan bisa dikirim.
- `githubRepo` terisi: tombol "Buat issue GitHub" otomatis muncul dengan judul
  dan isi laporan terisi.
- `kontakEmail` terisi: tombol "Kirim email" (mailto).
- `googleFormUrl` terisi: tombol "Buka formulir".
- Semua kosong: laporan tetap bisa disalin dari kotak teks.
- Jangan menaruh rahasia/API key rahasia di `config.js` (file ini publik).
  Turnstile **sitekey** memang publik; **secret**-nya hanya di Worker Secret.

## Rute (OSRM)

- Server demo `router.project-osrm.org` gratis tanpa key, tetapi **dibatasi
  untuk pemakaian wajar/demo**. Kalau situs ramai, pasang OSRM sendiri atau
  pakai layanan routing lain, lalu ubah `osrmUrl` di `config.js`.
- Profil yang dipakai: `driving` (kendaraan). Jarak/waktu adalah perkiraan.

## Kamera publik resmi (`data/kamera.json`)

Hanya untuk kamera milik desa/instansi yang **resmi dipublikasikan** dan boleh
disematkan/ditautkan. Jangan menambahkan CCTV pribadi, stream yang dibobol, atau
kamera yang memantau orang tanpa izin.

Saat ini terdaftar **81 kamera** dari dua sumber resmi (periksa juga
`meta.sumber` di file JSON):
- **Kab. Kendal** (6): Dashboard CCTV Kabupaten Kendal —
  <https://cctv.kendalkab.go.id/> (4 siaran MJPEG/snapshot aktif; 2 kamera
  tanpa nama lokasi). Koordinat Cepiring adalah perkiraan kawasan dari
  OpenStreetMap; kamera Purin ditempatkan di persimpangan lampu merah Simpang
  Tiga Purin dekat Tirto Arum dan SMK Kendal (bukan titik tiang kamera presisi).
- **Kota Semarang** (75 stream di 68 titik): Pantau Semar —
  <https://pantausemar.semarangkota.go.id/> (Dishub/Diskominfo/DPU Kota
  Semarang). Alamat stream HLS dapat berubah; perbarui dengan
  `node skrip/segarkan-kamera.mjs`.

Contoh format item:

```json
{
  "nama": "Simpang Bundaran Kebondalem",
  "pengelola": "Diskominfo Kab. Kendal",
  "area": "Kab. Kendal",
  "jenis": "youtube",
  "url": "https://www.youtube.com/watch?v=VIDEO_ID",
  "halaman": "https://contoh.go.id/kamera-resmi",
  "lat": -6.9327,
  "lon": 110.2056,
  "izin": "Publikasi resmi instansi",
  "catatan": "Opsional"
}
```

- `jenis`: `youtube` (iframe youtube-nocookie), `gambar` (gambar https sekali
  muat), `snapshot` (gambar https diperbarui tiap 5 detik), `mjpeg` (stream
  multipart MJPEG di `<img>`), `hls` (playlist `.m3u8` lewat `vendor/hls/`),
  atau `tautan` (hanya tautan halaman resmi).
- Semua URL wajib `https://`.
- `area` opsional untuk chip filter wilayah di dialog kamera.
- Jika `lat`/`lon` diisi, kamera muncul sebagai penanda ungu berukuran piksel
  tetap di peta. Saat zoom ≥ 13, muncul **kartu pratinjau CCTV fixed-pixel**
  (gaya Osiris: kartu 164×92 px di desktop, 132×74 px di HP, garis stem ke
  titik) yang posisinya diperbarui via `map.project` tanpa ikut skala zoom.
  Maksimal 6 kartu (4 di HP) dan 3 stream berat aktif sekaligus (2 di HP);
  kartu yang bertabrakan disaring, kartu dekat tepi atas dibalik ke bawah.
  **Klik kartu/penanda di peta** untuk langsung memutar stream di popup peta
  (beberapa stream di titik yang sama bisa dipilih lewat tombol tab di popup).
  Menu "Lainnya" → "Kamera publik" juga menampilkan daftar + tombol "Tonton
  siaran" (stream baru dimuat saat ditekan; menutup popup/dialog menghentikan
  stream).
- Penanda kamera bisa disembunyikan lewat menu **Lapisan** → "Kamera publik
  resmi".

## Siaga — risiko dasar statis (`data/risiko.json`)

Data dibangun ulang dengan `node skrip/buat-risiko.mjs` (butuh data
`sungai.geojson`, `jalan-utama.geojson`, dan konstanta profil InaRISK di dalam
skrip; tidak memanggil jaringan). File ini **statis** dan bukan data insiden
terkini.

- **Profil risiko Kab. Kendal** (`profil`): InaRISK BNPB —
  <https://inarisk.bnpb.go.id/> — data IKD tahun 2024 (`kode wilayah 3324`):
  indeks risiko 0,7248 (kategori sedang memakai ambang InaRISK: <0,4 rendah;
  0,4–0,8 sedang; ≥0,8 tinggi), penduduk 1.032.816 jiwa, jiwa terpapar banjir
  470.491, dan 221.056 rumah di daerah risiko tinggi banjir. Angka profil adalah
  data tingkat kabupaten, bukan per kelurahan.
- **Zona pantau genangan** (`zona`, 8 poligon): lingkaran radius 150 m di
  sekitar perlintasan jalan utama OpenStreetMap dengan sungai/saluran/aliran
  air. Dibentuk otomatis dari `jalan-utama.geojson` × `sungai.geojson`; murni
  **indikatif** untuk titik pantau genangan, bukan delineasi rendaman banjir
  resmi.
- **Titik** (`titik`, 19): 8 titik pantau genangan (tengah zona), 6 simpang
  lampu merah (`highway=traffic_signals` OSM yang dikelompokkan per ≤90 m),
  dan 5 fasilitas darurat (RSUD dr. H. Soewondo, Polres Kendal, PMI/UDD/Posko
  PMI Kabupaten Kendal). Semua berasal dari OpenStreetMap dan bisa belum
  lengkap.
- Setiap item memuat `sumber`, `keterangan`, `catatan`, dan koordinat; `meta`
  memuat `diperbarui`, `peringatan`, `metode_zona_banjir`, dan `sumber`.
- Tampilan: tab **Siaga** (Risiko, Titik pantau) serta checkbox `layerRisiko`,
  `layerZona`, dan `layerDarurat` di menu **Lapisan**.
- Untuk memperbarui angka InaRISK atau daftar fasilitas, edit konstanta di
  `skrip/buat-risiko.mjs`, jalankan ulang skrip, lalu naikkan `CACHE_VERSION`
  di `sw.js`.
- Batasan Fase 1: belum ada laporan warga terkini/real-time, auto-kedaluwarsa,
  atau rute menghindari bahaya (fase berikutnya). Titik rawan kebakaran dan
  riwayat kejadian kecelakaan/banjir belum tersedia dari sumber yang dapat
  diverifikasi, jadi tidak dicantumkan (tidak dikarang). Jangan menampilkan
  data ini sebagai peringatan dini resmi. Untuk darurat hubungi 112/110/113/119.

## Jalur API laporan (`functions/api/`)

Browser memanggil `https://peta-kebondalem.pages.dev/api/...`, lalu Pages Function
meneruskannya ke Worker `peta-kebondalem-laporan` lewat service binding `LAPORAN`
di `wrangler.toml`. Alasannya: XL Axiata mengalihkan alamat `*.workers.dev`
milik Worker ke halaman blokir (dicek 26 Desember 2026).

- Worker dan situs harus berada di satu akun Cloudflare. Deploy Worker dulu.
- Jalankan `wrangler pages deploy` dari folder utama repo; dari folder lain,
  `functions/` dan `wrangler.toml` tidak ikut.
- Setiap panggilan API memakai jatah harian Pages Functions paket gratis.
  Berkas statis tidak memakainya.
- GitHub Pages dan Netlify tidak menjalankan `functions/`. Situs di sana baru bisa
  memakai API bila origin-nya ditambahkan ke `ALLOWED_ORIGINS`.

## Data BMKG (tab Siaga, sub-tab BMKG)

Diambil langsung oleh browser dari data terbuka BMKG, tanpa API key dan tanpa
lewat Worker. Batas BMKG: 60 permintaan per menit per IP.

| Isi | Alamat (`https://www.bmkg.go.id/...`) | Dimuat ulang |
|---|---|---|
| Peringatan dini cuaca | `alerts/nowcast/id` atau `en` (RSS), lalu berkas CAP Jawa Tengah | 5 menit, selama halaman terlihat |
| Prakiraan cuaca | `publik/cuaca/{kode kelurahan}` | 60 menit, saat sub-tab terbuka |
| Gempa terbaru | `publik/gempa` | 5 menit, saat sub-tab terbuka |

- Kode kelurahan diambil dari `data/administrasi-kendal.geojson`. Tanpa pilihan
  kelurahan, prakiraan memakai Kebondalem (33.24.15.1006).
- Peringatan tampil bila titik tengah salah satu dari 20 kelurahan masuk poligon
  CAP dan masa berlakunya belum habis. Pita peringatan juga muncul di atas peta.
- Bila BMKG gagal dihubungi atau formatnya berubah, halaman menulis bahwa
  peringatan belum bisa diperiksa, bukan "tidak ada peringatan".
- Alamat lama `api.bmkg.go.id/publik/prakiraan-cuaca` dan
  `data.bmkg.go.id/DataMKG/TEWS/autogempa.json` sudah dialihkan ke alamat di atas.
- Ketentuan BMKG: wajib menulis "Sumber: BMKG"; penggunaan komersial butuh izin
  tertulis.

## Batas kelurahan (`data/administrasi-kendal.geojson`)

Sumber: **Badan Informasi Geospasial (BIG)**, layanan `BATAS_DESAKEL_AR` edisi
Juni 2026. Nama mengikuti sumber itu (Pekauman, Jetis, Banyutowo).

> **Sebelum rilis:** kolom lisensi pada layanan BIG kosong. Pastikan izin
> penggunaan ulangnya ke BIG.

- Bangun ulang: `node skrip/ambil-batas.mjs`. Skrip menulis
  `data/administrasi-kendal.geojson` untuk situs dan `backend/src/wilayah.js`
  untuk Worker, dari poligon yang sama. Setelah itu naikkan `CACHE_VERSION`.
- Geometri dipakai persis seperti dari BIG, hanya dipotong ke 20 kelurahan
  Kecamatan Kendal. Tidak ada pembulatan atau penyederhanaan.
- Atribusi yang tampil di situs: "Sumber: Badan Informasi Geospasial (BIG),
  2026", disertai keterangan bahwa batas bersifat indikatif.
- `pusat` adalah titik tengah kecamatan, dipakai sebagai cadangan jarak bila
  lokasi pengguna belum diketahui.
- `skrip/digitasi-administrasi.py` adalah cara lama (digitalisasi gambar) dan
  tidak dipakai lagi. Menjalankannya menimpa data BIG.

## Laporan warga near-realtime — Fase 2 (`backend/`)

Frontend tetap statis; backend terpisah berupa **Cloudflare Worker + D1 (free
tier)** di folder `backend/`. Jangan mencampur `backend/wrangler.toml` dengan
`wrangler.toml` root (yang dipakai Cloudflare Pages untuk `dist/`): jalankan
perintah wrangler dari folder `backend/`.

### Data & status

Tabel `laporan` (`backend/schema.sql`): `id`, `jenis` (`kejadian`/`usul`/`koreksi`),
`judul`, `kategori`, `deskripsi`, `perubahan`, `id_data`, `lat`, `lon`,
`location_text`, `location_method`, `accuracy_m`,
`wilayah`, `status`, `created_at`, `updated_at`, `expires_at`, `ip_hash`.

- Status awal selalu **`baru`**; label publik **"Laporan warga · belum
  diverifikasi"**. Status lain: `terverifikasi`, `ditolak`, `kedaluwarsa`.
- Endpoint publik hanya mengembalikan status `baru`/`terverifikasi` yang
  `expires_at`-nya belum lewat. `id_data` dan `ip_hash` tidak pernah
  dikembalikan; IP mentah tidak pernah disimpan (hanya SHA-256 bergaram untuk
  rate limit).
- Masa tampil kejadian ditentukan server: macet 2 jam; kecelakaan 4 jam;
  kebakaran dan listrik padam 6 jam; banjir/rob dan pohon tumbang 12 jam;
  lainnya 24 jam; sampah 3 hari; jalan rusak dan lampu jalan mati 7 hari.
- `wilayah` ditentukan server dari poligon kelurahan: nama kelurahan,
  `di luar Kecamatan Kendal`, atau kosong bila hanya patokan.
- Usul dan koreksi tampil **48 jam** (`LAPORAN_TTL_JAM`), lalu hilang otomatis
  dari daftar publik. Cron harian (`0 19 * * *` UTC) membersihkan baris
  kedaluwarsa >7 hari dan laporan `ditolak` >30 hari.
- Sumber selalu `warga`; laporan warga bukan data resmi, bukan peringatan dini,
  bukan pengganti layanan darurat 112/110/113/119.

### Endpoint

| Metode | Path | Keterangan |
| --- | --- | --- |
| `GET` | `/api/laporan?limit=100` | Daftar laporan aktif (publik), `Cache-Control: no-store` |
| `POST` | `/api/laporan` | Kirim laporan baru (JSON), wajib `Content-Type: application/json` |
| `PATCH` | `/api/laporan/:id` | Moderasi admin, header `Authorization: Bearer <ADMIN_TOKEN>` |
| `OPTIONS` | `/api/*` | Preflight CORS hanya untuk origin di `ALLOWED_ORIGINS` |

Contoh payload `POST` (dibuat otomatis oleh formulir):

```json
{
  "jenis": "kejadian",
  "kategori": "banjir",
  "deskripsi": "Air setinggi lutut",
  "lat": -6.8965,
  "lon": 110.2092,
  "location_text": "",
  "location_method": "peta",
  "accuracy_m": null,
  "turnstileToken": ""
}
```

Kategori kejadian: `banjir`, `kebakaran`, `macet`, `kecelakaan`, `jalan-rusak`,
`pohon-tumbang`, `listrik-padam`, `lampu-jalan-mati`, `sampah`, `lainnya` (wajib
`deskripsi`). Usul/koreksi juga mengirim `judul`, `perubahan`, dan `id_data`.

Validasi server: `jenis` harus dikenal; `judul` 3–120 karakter (usul/koreksi);
`kategori` ≤60; `deskripsi` ≤600; `perubahan` ≤80; `id_data` pola
`[A-Za-z0-9_.:/-]{1,80}`; lokasi wajib berupa koordinat, patokan
(`location_text` 3–160 karakter), atau keduanya; `lat`/`lon` boleh `null` bila
patokan diisi; `location_method` salah satu `gps`/`peta`/`fasilitas`/`patokan`
(`fasilitas` tidak berlaku untuk kejadian);
`accuracy_m` hanya disimpan untuk `gps`; koordinat numerik dan berada di sekitar Kecamatan
Kendal (`lat` -6,961…-6,878; `lon` 110,180…110,243); body ≤8 KB; rate limit
default 3 laporan/10 menit dan 15 laporan/24 jam per hash IP (429 + `Retry-After`).
CORS hanya origin persis yang terdaftar di `ALLOWED_ORIGINS` (tanpa wildcard).

Moderasi admin (contoh, token dari shell Anda sendiri — jangan ditempel ke
repo/chat):

```bash
API="https://peta-kebondalem-laporan.NAMA.workers.dev"
curl -X PATCH "$API/api/laporan/ID_LAPORAN" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"status":"terverifikasi"}'
```

Status yang sah: `baru`, `terverifikasi`, `ditolak`, `kedaluwarsa`.

### Halaman pengelola (`/admin`)

`admin.html`, `admin.css`, `admin.js`. Tidak ditautkan dari situs dan diberi
`noindex`; alamatnya bukan rahasia, yang melindungi data adalah token.

- Data lewat `GET /api/admin/laporan?status=baru|terverifikasi|ditolak`
  (`limit`, `sesudah`) dan `PATCH /api/laporan/:id`. Token diperiksa di Worker;
  `ip_hash` dan `id_data` tidak pernah dikirim.
- Token hanya di `sessionStorage` dan header `Authorization`. Teks laporan
  dipasang dengan `textContent`; CSP membatasi skrip dan tujuan data. Bila
  `laporanApiUrl` di `config.js` berubah, ubah juga `connect-src` di `admin.html`.
- 5 token salah mengunci alamat IP itu 10 menit (memori proses Worker), ditambah
  binding `ADMIN_LIMITER` di `backend/wrangler.toml`. Keduanya perkiraan karena
  Cloudflare memakai banyak proses, jadi token tetap harus acak dan panjang.
- `sw.js` tidak menyentuh `/admin`.

Mencoba di komputer/HP sendiri dengan token karangan (bukan token asli):

```bash
ADMIN_TOKEN=token-uji-lokal node backend/uji/server-lokal.mjs   # buka http://127.0.0.1:8787/admin
```

### Deploy backend (gratis)

Prasyarat: akun Cloudflare gratis dan `npx wrangler` (butuh login
`npx wrangler login`). Semua perintah dijalankan dari folder `backend/`.

```bash
cd ~/peta-kebondalem/backend
npx wrangler d1 create peta-kebondalem-laporan
# salin database_id hasil perintah di atas ke backend/wrangler.toml
npx wrangler d1 execute peta-kebondalem-laporan --file=schema.sql --remote
npx wrangler secret put ADMIN_TOKEN       # token acak panjang untuk moderasi
npx wrangler secret put IP_HASH_SALT      # garam acak untuk hash IP
# opsional bila Turnstile diaktifkan:
npx wrangler secret put TURNSTILE_SECRET
npx wrangler deploy
```

1. Sebelum deploy, sesuaikan `ALLOWED_ORIGINS` di `backend/wrangler.toml` dengan
   origin situs persis, mis. `"https://USERNAME.github.io,https://peta-kebondalem.pages.dev"`
   (jangan pakai wildcard). Untuk uji lokal sementara tambahkan
   `http://127.0.0.1:8080`; hapus lagi sebelum produksi.
2. Isi `laporanApiUrl` di `config.js` dengan URL Worker hasil deploy (tanpa `/`
   di akhir), mis. `https://peta-kebondalem-laporan.NAMA.workers.dev`.
3. Opsional Turnstile: buat widget di dashboard Cloudflare Turnstile untuk
   domain situs, isi `turnstileSiteKey` (publik) di `config.js`, simpan
   `TURNSTILE_SECRET` lewat `wrangler secret put`, lalu set
   `TURNSTILE_REQUIRED = "true"` di `backend/wrangler.toml`. Bila secret
   Turnstile ada, backend otomatis mewajibkan verifikasi; bila wajib tetapi
   secret belum ada, server gagal tertutup (503). Tanpa Turnstile, andalkan
   rate limit + moderasi admin.
4. Variabel non-rahasia lain di `backend/wrangler.toml`: `LAPORAN_TTL_JAM`,
   `RATE_LIMIT_JENDELA_MENIT`, `RATE_LIMIT_MAKS_JENDELA`,
   `RATE_LIMIT_MAKS_HARI`.
5. Rahasia hanya lewat Worker Secret/`.dev.vars` lokal (`.dev.vars` diabaikan
   git; contoh nama variabel ada di `backend/.dev.vars.example`). Jangan pernah
   menaruh `ADMIN_TOKEN`/`TURNSTILE_SECRET`/`IP_HASH_SALT` di `config.js` atau
   dokumen.

Batas gratis Cloudflare (acuan dokumentasi resmi Des 2026): Workers Free
100.000 request/hari; D1 Free 5 juta baris dibaca/hari, 100.000 baris
ditulis/hari, 5 GB penyimpanan, 10 database. Polling 25 detik hanya saat tab
terlihat (sekitar 1.152 request per 8 jam per tab aktif) dan laporan lama
dibersihkan cron agar kuota aman untuk situs lingkungan.

### Pemberitahuan Telegram (opsional)

Setiap laporan baru dikirim ke chat Telegram pengelola: judul, keterangan,
kelurahan, tautan peta, dan tautan `/admin` (`ADMIN_URL` di
`backend/wrangler.toml`). IP dan hash IP tidak ikut. Bila Telegram gagal,
laporan tetap tersimpan. Tanpa kedua secret di bawah, fitur ini mati.

1. Di Telegram, buka **@BotFather**, kirim `/newbot`, simpan token yang diberikan.
2. Buka bot baru itu dan kirim `/start` (bot tidak bisa menyapa lebih dulu).
3. Dari folder `backend/`, jalankan perintah berikut. Token diketik tersembunyi;
   angka pada `"chat":{"id":...` adalah ID chat Anda:

```bash
read -rs -p "Token bot: " T; echo
curl -s "https://api.telegram.org/bot$T/getUpdates"; echo; unset T
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_CHAT_ID
npx wrangler deploy
```

### Lokasi laporan

Pengguna memilih salah satu cara: **Lokasi saya** (GPS akurasi tinggi dengan
lingkaran akurasi), **Pilih di peta** (peta layar penuh, pin tetap di tengah,
peta yang digeser), atau **Tulis patokan** tanpa koordinat. Koreksi data juga
punya **Fasilitas yang ada**. Tidak ada titik terpilih sebelum pengguna
menggeser peta atau GPS ditemukan. Laporan tanpa koordinat hanya tampil di
daftar (tab **Siaga**), bukan di peta. Database yang sudah ada perlu migrasi: lihat
`backend/MIGRASI.md`.

### Uji & pengembangan lokal

Coba situs lengkap dengan form laporan di komputer/HP sendiri. Data hanya di
memori dan tidak menyentuh produksi:

```bash
node backend/uji/server-lokal.mjs   # buka http://127.0.0.1:8787
```

```bash
node backend/uji/uji-worker.mjs   # uji Worker + skema D1 (Node 22+, node:sqlite)
```

Uji memakai SQLite in-memory untuk menguji CORS, validasi, rate limit, status
publik, moderasi admin, Turnstile (mock), dan cron pembersihan. Untuk
`wrangler dev` lokal, buat database lokal lalu jalankan dari `backend/`:

```bash
npx wrangler d1 execute peta-kebondalem-laporan --file=schema.sql --local
npx wrangler dev --local
```

Service worker sengaja **tidak** meng-cache API lintas-origin (maupun
`/api/laporan` same-origin bila dipasang reverse proxy). Saat offline atau
server gagal, peta tetap memakai cache data statis dan formulir kembali ke
alur salin/GitHub/Google Form/email.

## PWA & offline

- `manifest.webmanifest` + `icons/icon-{180,192,512}.png` (dibuat dengan
  `python skrip/buat-ikon.py`).
- `sw.js` menyimpan app shell & semua data ke cache `peta-kebondalem-v<N>`
  (saat ini `peta-kebondalem-v44`). Saat aktivasi, cache versi lama milik situs
  ini dihapus, lalu `skipWaiting()` dan `clients.claim()` membuat versi baru
  langsung menggantikan yang lama.
- **Navigasi halaman** (request `mode: navigate`) dilayani **network-first**:
  jaringan dicoba lebih dulu; bila offline/gagal, pakai salinan cache halaman
  utama; bila cache juga tidak ada, service worker mengembalikan `Response`
  503 (tidak pernah `undefined`/promise gagal).
- **Response redirected tidak pernah disimpan atau dikembalikan.** Cloudflare
  Pages mengalihkan `/index.html` ke `/` (HTTP 308); precache halaman utama
  mengambil `/` langsung, dan response jaringan yang tetap bertanda
  `redirected` dibangun ulang menjadi `Response` biasa sebelum dikembalikan ke
  browser. Hanya response berstatus **ok (2xx)** yang masuk cache.
- `data/*.json` (fasilitas, kamera) dilayani **network-first**: coba jaringan
  dulu agar data terbaru dipakai, lalu simpan ke cache; bila offline/gagal,
  pakai salinan cache. Aset app shell lainnya tetap cache-first.
- Endpoint laporan warga (`/api/laporan`) **tidak pernah di-cache** oleh service
  worker (baik lintas-origin ke Worker maupun `/api/laporan` same-origin bila
  dipasang reverse proxy); permintaan API selalu langsung ke jaringan.
- **Setiap kali mengubah file situs**, naikkan `CACHE_VERSION` di `sw.js`
  (mis. jadi `peta-kebondalem-v45`) agar cache lama diganti. Perubahan file
  di `backend/` (Worker) tidak membutuhkan kenaikan versi cache frontend.
- Tile peta, style OpenFreeMap, OSRM, dan API laporan tidak di-cache (butuh
  internet).

## Tampilan 3D

- Menu "Lainnya" → "Tampilan 3D" memiringkan peta (pitch 60°) dan menampilkan bangunan
  timbul. Style Liberty sudah punya layer `building-3d`; untuk style Dark/Terang
  ada layer fallback `fill-extrusion` dari source `openmaptiles`.
- Peta satelit hanya bisa dimiringkan (tidak ada bangunan 3D).
- **Terrain bukit 3D** (checkbox di bawah peta): memakai tile elevasi gratis
  AWS Terrain Tiles (`encoding: 'terrarium'`, tanpa API key) + layer `hillshade`
  + `map.setTerrain({ exaggeration: 1.5 })`. Otomatis menyalakan mode 3D.
  Bisa diganti DEM MapTiler/Mapbox bila mau.

## Menghubungkan Maps API lain (opsional)

- **MapTiler**: ganti `STYLE_URL`/style di `app.js` ke
  `https://api.maptiler.com/maps/streets-v2/style.json?key=KEY_ANDA` (terrain tersedia).
- **Mapbox**: perlu Mapbox GL JS atau style kompatibel; token `pk.` di klien.
- **Google Maps**: API berbeda; perlu Google Maps JavaScript API + billing.
- Pada situs statis API key selalu terlihat di browser: batasi lewat domain/referrer
  di dashboard penyedia.

## Deploy gratis (publik)

Build tidak butuh dependensi eksternal. `skrip/siapkan-deploy.mjs` menyalin
hanya file runtime ke `dist/` (tanpa `.git`, backup, skrip, atau dokumen) dan
memverifikasi semua aset `sw.js` sudah ikut tersalin.

```bash
cd ~/peta-kebondalem
node skrip/siapkan-deploy.mjs   # hasil: dist/
```

### GitHub Pages (subdomain gratis `username.github.io`)

1. Buat repo kosong di GitHub (`USERNAME/peta-kebondalem`), lalu push:

```bash
cd ~/peta-kebondalem
git remote add origin https://github.com/USERNAME/peta-kebondalem.git
git push -u origin main
```

2. Di repo: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Workflow `.github/workflows/pages.yml` otomatis build `dist/` dan deploy
   setiap push ke `main` (atau jalankan manual via tab **Actions**).
4. URL: `https://USERNAME.github.io/peta-kebondalem/`.
   `.nojekyll` sudah disertakan agar GitHub Pages tidak memproses Jekyll.
   `git push` butuh autentikasi GitHub (HTTPS + PAT atau SSH); jangan simpan token di repo.

### Netlify

- **Via GitHub (disarankan):** Netlify → *Add new site* → *Import an existing
  project* → pilih repo. Konfigurasi sudah ada di `netlify.toml`:
  build command `node skrip/siapkan-deploy.mjs`, publish `dist`, Node 20.
- **Drag-and-drop:** jalankan `node skrip/siapkan-deploy.mjs`, lalu tarik folder
  `dist/` ke Netlify Drop.
- URL: `https://NAMA-SITE.netlify.app` (bisa diganti nama di Site settings).
- Header cache (`sw.js`/`index.html`/`config.js` no-cache, manifest) diatur di `_headers`.

### Cloudflare Pages

- **Via GitHub:** Cloudflare Dashboard → *Workers & Pages* → *Create* → *Pages*
  → *Connect to Git* → pilih repo. Isi:
  - Framework preset: `None`
  - Build command: `node skrip/siapkan-deploy.mjs`
  - Build output directory: `dist`
  (samakan nama proyek di `wrangler.toml` bila `peta-kebondalem` sudah dipakai).
- **Via CLI (butuh akun Cloudflare):**

```bash
node skrip/siapkan-deploy.mjs
npx wrangler login
npx wrangler pages deploy dist --project-name=peta-kebondalem
```

- URL: `https://peta-kebondalem.pages.dev`.
- Header cache diatur `_headers` (didukung Cloudflare Pages & Netlify).

### Paket ZIP untuk analisis (Claude)

```bash
python skrip/buat-paket.py
# default: rilis/peta-kebondalem-analisis-claude.zip
python skrip/buat-paket.py --out ~/storage/downloads/peta-kebondalem-analisis-claude.zip
```

Isi: kode situs, data, ikon, vendor MapLibre, skrip, konfigurasi deploy, dan
`CATATAN-ANALISIS.md`. Tidak menyertakan `.git`, backup `*.bak-*`, `dist/`,
atau ZIP lain.

## Memperbarui data

```bash
node skrip/segarkan-data.mjs      # fasilitas -> data/fasilitas.json
node skrip/segarkan-lapisan.mjs   # sungai, jalan utama, batas perkiraan
node skrip/buat-risiko.mjs        # profil risiko + titik pantau -> data/risiko.json
node skrip/ambil-batas.mjs        # batas 20 kelurahan dari BIG (situs + Worker)
python skrip/buat-ikon.py         # buat ulang ikon PWA
```

Pengambilan data butuh internet (Overpass API, BIG). Data juga bisa diedit manual.
`segarkan-data.mjs` menolak menulis bila respons Overpass memuat `remark`
(mis. query timeout/error) dan mempertahankan `data/fasilitas.json` lama.

## Struktur file

```
peta-kebondalem/
├── index.html
├── style.css
├── bahasa/ (id.js dan en.js: semua teks, kunci sama; bahasa.js: pilihan bahasa)
├── app.js
├── peta2d.js (peta cadangan tanpa WebGL)
├── config.js
├── manifest.webmanifest
├── sw.js
├── netlify.toml
├── wrangler.toml
├── _headers
├── .nojekyll
├── .github/workflows/pages.yml
├── CATATAN-ANALISIS.md
├── data/
│   ├── fasilitas.json
│   ├── sungai.geojson
│   ├── jalan-utama.geojson
│   ├── batas-perkiraan.geojson
│   ├── kamera.json
│   ├── risiko.json
│   └── administrasi-kendal.geojson
├── functions/api/ (Cloudflare Pages: meneruskan /api/* ke Worker)
├── backend/ (opsional; TIDAK ikut dist/ frontend)
│   ├── wrangler.toml (Worker + D1 + cron)
│   ├── schema.sql (tabel laporan)
│   ├── package.json
│   ├── .dev.vars.example
│   ├── src/index.js (Cloudflare Worker API /api/laporan)
│   └── uji/uji-worker.mjs (uji backend via node:sqlite)
├── fonts/ (Plus Jakarta Sans + LICENSE)
├── icons/ (icon-180/192/512.png, pola-latar.svg)
├── vendor/maplibre/
├── vendor/hls/ (pemutar HLS lokal, hls.light.min.js + LICENSE)
├── vendor/leaflet/ (peta cadangan 2D)
├── skrip/
│   ├── segarkan-data.mjs
│   ├── segarkan-lapisan.mjs
│   ├── segarkan-kamera.mjs
│   ├── buat-risiko.mjs
│   ├── digitasi-administrasi.py (butuh Pillow)
│   ├── batas-administrasi-kecamatan-kendal.jpg (gambar sumber, 950×644)
│   ├── buat-ikon.py
│   ├── buat-pola.mjs (pola latar)
│   ├── siapkan-deploy.mjs
│   └── buat-paket.py
└── README.md
```

## Catatan & batasan

- Data OSM belum lengkap: 12 dari 20 kelurahan belum punya data fasilitas sama sekali
  (26 Desember 2026).
- "Batas perkiraan" bukan batas resmi kelurahan.
- Nomor 112/110/113/119 adalah nomor darurat nasional Indonesia.
- Data OSM wajib mencantumkan atribusi "© OpenStreetMap contributors".

## Data tambahan, status verifikasi, dan laporan (v13)

- `data/fasilitas.json`: hasil OSM, ditulis ulang oleh `skrip/segarkan-data.mjs`. Jangan menambah entri manual di sini.
- `data/tambahan.json`: entri non-OSM dari sumber resmi atau berlisensi terbuka
  (wajib `sumber` dan `sumber_url`). ID `overture/...` berasal dari Overture Maps
  Places; asal dan lisensi tiap titik ada di `skrip/calon-fasilitas.json`
  dan `skrip/calon-fasilitas-2.json`.
- `data/verifikasi.json`: `{ "<id>": { "status": "terverifikasi|perlu-diperiksa|belum", "sumber": "", "tanggal": "YYYY-MM-DD", "catatan": "" } }`. Tanpa entri = belum terverifikasi. "terverifikasi" tanpa sumber dan tanggal ditampilkan sebagai "perlu diperiksa".
- Laporan warga (Fase 2): isi `laporanApiUrl` di `config.js` dengan URL
  Cloudflare Worker (`backend/`) agar laporan terkirim ke server dan tampil
  near-realtime; `turnstileSiteKey` opsional (publik). Bila kosong, alur lama
  tetap dipakai (`googleFormUrl`, `githubRepo`, `kontakEmail`, atau salin teks).
- Laporan warga di peta bersifat sementara (default 48 jam), berstatus awal
  `baru`/**belum diverifikasi**, dan bukan layanan darurat.
- Audit data: `node skrip/audit-data.mjs`.
