# Migrasi 0001: lokasi fleksibel dan laporan kejadian

Mengubah tabel `laporan` di D1: `lat` dan `lon` boleh kosong, lalu menambah
`location_text`, `location_method`, dan `accuracy_m`, serta mengizinkan jenis
`kejadian`. Nama kelurahan memakai kolom `wilayah` yang sudah ada. Baris lama tetap ada;
`location_method`-nya kosong karena caranya memang tidak tercatat.

Hanya untuk database yang sudah ada. Database baru cukup memakai `schema.sql`.

Jalankan semua perintah dari folder `backend/`.

## 1. Uji di lokal

```bash
node uji/uji-worker.mjs    # termasuk uji migrasi dengan data contoh
```

## 2. Backup produksi

```bash
mkdir -p ~/Backups
npx wrangler d1 export peta-kebondalem-laporan --remote --output="$HOME/Backups/laporan-sebelum-0001.sql"
grep -c '^INSERT INTO' ~/Backups/laporan-sebelum-0001.sql
```

Simpan berkasnya di luar folder proyek dan jangan di-commit: isinya termasuk
hash IP. Selama ekspor berjalan, database sebentar tidak bisa melayani situs.

Catat juga titik pemulihan D1 (Time Travel):

```bash
npx wrangler d1 time-travel info peta-kebondalem-laporan
```

## 3. Hitung baris sebelum migrasi

```bash
npx wrangler d1 execute peta-kebondalem-laporan --remote --command="SELECT status, COUNT(*) AS jumlah FROM laporan GROUP BY status"
```

## 4. Jalankan migrasi

```bash
npx wrangler d1 execute peta-kebondalem-laporan --remote --file=migrasi/0001_lokasi_fleksibel.sql
```

Menjalankannya dua kali aman: perintah pertama akan gagal dengan "duplicate
column name" dan data tidak berubah.

## 5. Periksa hasil

Ulangi perintah langkah 3; angkanya harus sama (kecuali ada laporan baru yang
masuk di antaranya). Lalu:

```bash
npx wrangler d1 execute peta-kebondalem-laporan --remote --command="PRAGMA table_info(laporan)"
```

Kolom `notnull` untuk `lat` dan `lon` harus 0.

## 6. Urutan rilis

1. Migrasi D1 (Worker lama tetap bisa jalan dengan tabel baru).
2. Worker: `npx wrangler deploy`.
3. Situs (Cloudflare Pages).

Jangan dibalik: Worker baru membutuhkan kolom baru, dan situs baru mengirim jenis
`kejadian` yang ditolak Worker lama.

## Bila perlu kembali

- Ada masalah setelah langkah 4: `npx wrangler d1 time-travel restore peta-kebondalem-laporan --bookmark=BOOKMARK_LANGKAH_2`.
  Laporan yang masuk setelah titik itu ikut hilang.
- Hanya Worker yang bermasalah: `npx wrangler rollback`. Database tidak perlu
  dikembalikan, tetapi Worker lama menampilkan laporan tanpa koordinat di titik
  0,0. Tolak dulu laporan seperti itu lewat moderasi.
