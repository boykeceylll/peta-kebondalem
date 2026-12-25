-- Skema D1 untuk laporan warga Kecamatan Kendal.
-- Database yang sudah ada: jangan pakai berkas ini, lihat MIGRASI.md.
-- Jalankan (database baru): npx wrangler d1 execute peta-kebondalem-laporan --file=schema.sql --remote
-- Tidak ada kolom kontak/IP mentah; hanya hash IP bergaram untuk rate limit.

CREATE TABLE IF NOT EXISTS laporan (
  id TEXT PRIMARY KEY,
  jenis TEXT NOT NULL CHECK (jenis IN ('kejadian', 'usul', 'koreksi')),
  judul TEXT NOT NULL,
  -- Kejadian: id kategori (mis. 'banjir'). Usul/koreksi: label kategori fasilitas.
  kategori TEXT NOT NULL DEFAULT '',
  deskripsi TEXT NOT NULL DEFAULT '',
  perubahan TEXT NOT NULL DEFAULT '',
  id_data TEXT NOT NULL DEFAULT '',
  -- Boleh kosong bila location_text (patokan) diisi.
  lat REAL,
  lon REAL,
  location_text TEXT NOT NULL DEFAULT '',
  -- '' = laporan lama sebelum migrasi 0001 (cara tidak tercatat).
  location_method TEXT NOT NULL DEFAULT ''
    CHECK (location_method IN ('', 'gps', 'peta', 'fasilitas', 'patokan')),
  accuracy_m REAL,
  -- Nama kelurahan dari poligon, 'di luar Kecamatan Kendal', atau '' (hanya patokan).
  wilayah TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'baru'
    CHECK (status IN ('baru', 'terverifikasi', 'ditolak', 'kedaluwarsa')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip_hash TEXT NOT NULL DEFAULT '',
  CHECK ((lat IS NULL) = (lon IS NULL)),
  CHECK (lat IS NOT NULL OR location_text <> '')
);

CREATE INDEX IF NOT EXISTS idx_laporan_publik
  ON laporan (status, expires_at, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_laporan_ip
  ON laporan (ip_hash, created_at);
