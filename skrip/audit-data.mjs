// Audit data/fasilitas.json -> DATA-AUDIT.md. Hanya membaca data, tidak mengubahnya.
// Pakai (dari akar proyek): node skrip/audit-data.mjs
// Status verifikasi opsional di data/verifikasi.json (terpisah agar tidak tertimpa segarkan-data.mjs):
// { "<id>": { "status": "terverifikasi|belum|perlu-diperiksa", "sumber": "...", "tanggal": "YYYY-MM-DD" } }
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';

const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
const pick = (o, ...keys) => keys.map((k) => o[k]).find((v) => v !== undefined && v !== null && v !== '');

const raw = read('data/fasilitas.json');
const extra = existsSync('data/tambahan.json') ? read('data/tambahan.json').items || [] : [];
let list = Array.isArray(raw) ? raw : raw.items || raw.fasilitas || raw.features || raw.data;
if (!Array.isArray(list) || !list.length) {
  console.error('Daftar fasilitas tidak ditemukan/kosong. Struktur data perlu diperiksa.');
  process.exit(2);
}
list = list.concat(extra);
const rows = list.map((e, i) => {
  const p = e.properties ? { id: e.id, ...e.properties } : e;
  const c = e.geometry?.coordinates || [];
  const num = (v) => (v === undefined ? NaN : Number(v));
  return {
    i,
    id: pick(p, 'id', 'osmId', 'osm_id'),
    nama: pick(p, 'nama', 'name'),
    kategori: pick(p, 'kategori', 'category', 'cat'),
    alamat: pick(p, 'alamat', 'address', 'lokasi'),
    lat: num(pick(p, 'lat', 'latitude') ?? c[1]),
    lon: num(pick(p, 'lon', 'lng', 'longitude') ?? c[0]),
  };
});

const label = (r) => `#${r.i} ${r.id ?? '(tanpa id)'} — ${r.nama ?? '(tanpa nama)'}`;
const valid = (r) => Number.isFinite(r.lat) && Number.isFinite(r.lon) && Math.abs(r.lat) <= 90 && Math.abs(r.lon) <= 180;
const meter = (a, b) => {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
};

const seen = new Set();
const dupId = [];
const dupTempat = [];
const byName = new Map();
for (const r of rows) {
  if (r.id !== undefined) {
    if (seen.has(String(r.id))) dupId.push(label(r));
    seen.add(String(r.id));
  }
  if (!r.nama || !valid(r)) continue;
  const key = String(r.nama).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const others = byName.get(key) || [];
  for (const o of others) if (meter(o, r) < 50) dupTempat.push(`${label(o)} ↔ ${label(r)}`);
  byName.set(key, [...others, r]);
}

// Pusat & radius dibaca dari lingkaran perkiraan, bukan ditebak.
let luar = null;
const batas = 'data/batas-perkiraan.geojson';
if (existsSync(batas)) {
  const g = read(batas);
  const geom = (g.features?.[0] || g).geometry || g;
  let ring = geom.coordinates;
  while (Array.isArray(ring?.[0]?.[0])) ring = ring[0];
  if (Array.isArray(ring?.[0])) {
    const a = ring[0], z = ring[ring.length - 1];
    const pts = a[0] === z[0] && a[1] === z[1] ? ring.slice(0, -1) : ring;
    const center = {
      lon: pts.reduce((s, p) => s + p[0], 0) / pts.length,
      lat: pts.reduce((s, p) => s + p[1], 0) / pts.length,
    };
    const radius = Math.max(...pts.map(([lon, lat]) => meter(center, { lat, lon })));
    luar = {
      center, radius,
      list: rows.filter((r) => valid(r) && meter(center, r) > radius).map((r) => `${label(r)} (${Math.round(meter(center, r))} m)`),
    };
  }
}

const verif = existsSync('data/verifikasi.json') ? read('data/verifikasi.json') : {};
const statusOf = (r) => {
  const v = verif[r.id];
  if (!v) return 'belum';
  if (v.status === 'terverifikasi') return v.sumber && v.tanggal ? 'terverifikasi' : 'perlu-diperiksa';
  return v.status === 'perlu-diperiksa' ? 'perlu-diperiksa' : 'belum';
};

const count = (fn) => rows.reduce((m, r) => m.set(fn(r), (m.get(fn(r)) || 0) + 1), new Map());
const bullets = (a) => (a.length ? a.map((x) => `- ${x}`).join('\n') : '- Tidak ada');
const table = (m) => [...m].sort((a, b) => b[1] - a[1]).map(([k, v]) => `- ${k}: ${v}`).join('\n');

const badCoord = rows.filter((r) => !valid(r)).map(label);
const noCat = rows.filter((r) => !r.kategori).map(label);

writeFileSync('DATA-AUDIT.md', `# Audit data fasilitas

Dibuat: ${new Date().toISOString().slice(0, 10)} oleh skrip/audit-data.mjs

## Jumlah total
${rows.length}

## Distribusi kategori
${table(count((r) => r.kategori ?? '(kosong)'))}

## ID duplikat
${bullets(dupId)}

## Kemungkinan tempat ganda (nama sama, < 50 m; perlu dicek manusia)
${bullets(dupTempat)}

## Koordinat bermasalah
${bullets(badCoord)}

## Data kosong
Tanpa ID:
${bullets(rows.filter((r) => r.id === undefined).map(label))}

Tanpa nama:
${bullets(rows.filter((r) => !r.nama).map(label))}

Tanpa kategori:
${bullets(noCat)}

Tanpa alamat/lokasi: ${rows.filter((r) => !r.alamat).length}

## Di luar lingkaran perkiraan (bukan batas administratif)
${luar ? `Pusat ${luar.center.lat.toFixed(5)}, ${luar.center.lon.toFixed(5)}; radius ±${Math.round(luar.radius)} m\n\n${bullets(luar.list)}` : 'Tidak diperiksa: data/batas-perkiraan.geojson tidak terbaca.'}

## Status verifikasi
${table(count(statusOf))}

## Kebutuhan survei lapangan
${bullets(rows.filter((r) => statusOf(r) !== 'terverifikasi').map(label))}
`);
if (existsSync('skrip/catatan-survei.md')) appendFileSync('DATA-AUDIT.md', '\n' + readFileSync('skrip/catatan-survei.md', 'utf8'));

const fatal = dupId.length + badCoord.length + noCat.length;
console.log(`${rows.length} fasilitas, ${fatal} masalah fatal. Lihat DATA-AUDIT.md`);
process.exit(fatal ? 1 : 0);
