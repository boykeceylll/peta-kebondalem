-- Migrasi 0001: lokasi laporan fleksibel dan laporan kejadian.
-- Jenis baru 'kejadian' (banjir, kebakaran, macet, dst.).
-- lat/lon boleh kosong; tambah location_text, location_method, accuracy_m.
-- Baca backend/MIGRASI.md (backup dulu!) sebelum menjalankannya di produksi.
--
-- SQLite tidak bisa melepas NOT NULL dari kolom, jadi tabel dibuat ulang:
-- buat tabel baru -> salin semua baris -> hapus tabel lama -> ganti nama.

-- Pengaman: bila migrasi ini sudah pernah dijalankan, baris berikut gagal
-- ("duplicate column name") dan tidak ada data yang tersentuh.
ALTER TABLE laporan ADD COLUMN location_text TEXT NOT NULL DEFAULT '';

CREATE TABLE laporan_baru (
  id TEXT PRIMARY KEY,
  jenis TEXT NOT NULL CHECK (jenis IN ('kejadian', 'usul', 'koreksi')),
  judul TEXT NOT NULL,
  kategori TEXT NOT NULL DEFAULT '',
  deskripsi TEXT NOT NULL DEFAULT '',
  perubahan TEXT NOT NULL DEFAULT '',
  id_data TEXT NOT NULL DEFAULT '',
  lat REAL,
  lon REAL,
  location_text TEXT NOT NULL DEFAULT '',
  location_method TEXT NOT NULL DEFAULT ''
    CHECK (location_method IN ('', 'gps', 'peta', 'fasilitas', 'patokan')),
  accuracy_m REAL,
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

INSERT INTO laporan_baru
  (id, jenis, judul, kategori, deskripsi, perubahan, id_data, lat, lon,
   location_text, wilayah, status, created_at, updated_at, expires_at, ip_hash)
SELECT
   id, jenis, judul, kategori, deskripsi, perubahan, id_data, lat, lon,
   location_text, wilayah, status, created_at, updated_at, expires_at, ip_hash
FROM laporan;

DROP TABLE laporan;

ALTER TABLE laporan_baru RENAME TO laporan;

CREATE INDEX idx_laporan_publik ON laporan (status, expires_at, created_at DESC);

CREATE INDEX idx_laporan_ip ON laporan (ip_hash, created_at);
