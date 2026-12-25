#!/usr/bin/env node
/**
 * Ambil fasilitas umum di Kecamatan Kendal dan sekitarnya dari OpenStreetMap (Overpass API).
 * Data © OpenStreetMap contributors, ODbL 1.0.
 *
 * Pemakaian: node skrip/segarkan-data.mjs
 * Hasil: data/fasilitas.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'data', 'fasilitas.json');

// Kotak yang memuat 20 kelurahan Kecamatan Kendal (lihat skrip/ambil-batas.mjs) dan
// sedikit wilayah tetangga: selatan, barat, utara, timur.
const KOTAK = [-6.96, 110.178, -6.879, 110.236];
const PUSAT = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'administrasi-kendal.geojson'), 'utf8')).pusat;
const OVERPASS = 'https://overpass-api.de/api/interpreter';

const KATEGORI = [
  {
    id: 'kesehatan',
    label: 'Kesehatan',
    warna: '#e5484d',
    cocok: (t) =>
      ['hospital', 'clinic', 'doctors', 'dentist', 'pharmacy'].includes(t.amenity) ||
      Boolean(t.healthcare),
  },
  {
    id: 'darurat',
    label: 'Keamanan & Darurat',
    warna: '#f76808',
    cocok: (t) =>
      ['police', 'fire_station', 'ambulance_station'].includes(t.amenity) ||
      t.emergency === 'ambulance_station',
  },
  {
    id: 'pemerintahan',
    label: 'Pemerintahan & Layanan',
    warna: '#3e63dd',
    cocok: (t) =>
      t.office === 'government' ||
      ['townhall', 'post_office', 'community_centre', 'library', 'shelter', 'toilets'].includes(t.amenity),
  },
  {
    id: 'ibadah',
    label: 'Ibadah',
    warna: '#30a46c',
    cocok: (t) => t.amenity === 'place_of_worship',
  },
  {
    id: 'pendidikan',
    label: 'Pendidikan',
    warna: '#8e4ec6',
    cocok: (t) => ['school', 'kindergarten', 'college', 'university'].includes(t.amenity),
  },
  {
    id: 'transportasi',
    label: 'Transportasi',
    warna: '#0091ff',
    cocok: (t) => ['fuel', 'bus_station'].includes(t.amenity),
  },
  {
    id: 'belanja',
    label: 'Belanja & Pasar',
    warna: '#d6409f',
    cocok: (t) =>
      t.amenity === 'marketplace' ||
      ['supermarket', 'convenience', 'mall'].includes(t.shop),
  },
  {
    id: 'olahraga',
    label: 'Olahraga & Taman',
    warna: '#12a594',
    cocok: (t) =>
      ['park', 'stadium', 'sports_centre', 'pitch', 'playground', 'garden'].includes(t.leisure),
  },
];

const GENERIC_NAMES = new Set([
  'musholla',
  'mushola',
  'mushola ',
  'musholla ',
  'masjid',
  'taman',
  'balai desa',
]);

function haversine(a, b) {
  const R = 6371000;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const lat1 = toRad(a[0]);
  const lat2 = toRad(b[0]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

const query = `[out:json][timeout:40];
(
  nwr["amenity"~"^(hospital|clinic|doctors|dentist|pharmacy|police|fire_station|ambulance_station|post_office|townhall|community_centre|library|marketplace|bus_station|fuel|school|kindergarten|college|university|place_of_worship|shelter|toilets)$"](${KOTAK.join(',')});
  nwr["healthcare"](${KOTAK.join(',')});
  nwr["office"="government"](${KOTAK.join(',')});
  nwr["shop"~"^(supermarket|convenience|mall)$"](${KOTAK.join(',')});
  nwr["leisure"~"^(park|stadium|sports_centre|pitch|playground|garden)$"](${KOTAK.join(',')});
);
out center tags;`;

const res = await fetch(OVERPASS, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/x-www-form-urlencoded',
    'User-Agent': 'osm-facility-refresh/1.0',
  },
  body: new URLSearchParams({ data: query }),
});
if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
const raw = await res.json();
if (raw && Object.prototype.hasOwnProperty.call(raw, 'remark')) {
  throw new Error(`Overpass mengembalikan remark: ${String(raw.remark).trim()}`);
}
if (!raw || !Array.isArray(raw.elements)) {
  throw new Error('Respons Overpass tidak memuat daftar elements');
}

const seen = new Set();
const items = [];
for (const el of raw.elements || []) {
  const t = el.tags || {};
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  if (typeof lat !== 'number' || typeof lon !== 'number') continue;

  const kategori = KATEGORI.find((k) => k.cocok(t));
  if (!kategori) continue;

  const nama = (t.name || '').trim();
  const namaLower = nama.toLowerCase();
  const penting = ['kesehatan', 'darurat', 'pemerintahan'].includes(kategori.id);

  // Lewati yang tanpa nama (kecuali fasilitas penting) dan nama generik.
  if ((!nama || GENERIC_NAMES.has(namaLower)) && !penting) continue;

  const key = `${lat.toFixed(5)},${lon.toFixed(5)},${namaLower}`;
  if (seen.has(key)) continue;
  seen.add(key);

  const alamat = [t['addr:street'], t['addr:city'] || t['addr:suburb']]
    .filter(Boolean)
    .join(', ');

  items.push({
    id: `${el.type}/${el.id}`,
    nama: nama || 'Fasilitas (tanpa nama)',
    kategori: kategori.id,
    jenis: t.amenity || t.shop || t.leisure || t.healthcare || 'lain',
    lat: Number(lat.toFixed(6)),
    lon: Number(lon.toFixed(6)),
    jarak_m: haversine(PUSAT, [lat, lon]),
    alamat: alamat || undefined,
    telepon: t.phone || t['contact:phone'] || undefined,
    jam: t.opening_hours || undefined,
    website: t.website || t['contact:website'] || undefined,
  });
}

items.sort((a, b) => a.kategori.localeCompare(b.kategori) || a.jarak_m - b.jarak_m || a.nama.localeCompare(b.nama));

const hasil = {
  meta: {
    judul: 'Peta Kecamatan Kendal',
    wilayah: 'Kecamatan Kendal dan sekitarnya, Kabupaten Kendal, Jawa Tengah',
    pusat: PUSAT,
    kotak: KOTAK,
    sumber: 'OpenStreetMap via Overpass API',
    lisensi: 'Data © OpenStreetMap contributors, ODbL 1.0',
    diambil: new Date().toISOString().slice(0, 10),
    catatan:
      'Data OpenStreetMap bisa belum lengkap. Verifikasi lokasi penting secara langsung.',
  },
  kategori: KATEGORI.map(({ id, label, warna }) => ({ id, label, warna })),
  items,
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(hasil, null, 2) + '\n');
console.log(`Tersimpan: ${OUT} (${items.length} fasilitas)`);
