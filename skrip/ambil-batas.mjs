#!/usr/bin/env node
/**
 * Ambil batas 20 kelurahan Kecamatan Kendal dari layanan BIG (Badan Informasi
 * Geospasial), sederhanakan, lalu tulis dua berkas dengan poligon yang sama:
 *   data/administrasi-kendal.geojson  (dipakai situs)
 *   backend/src/wilayah.js            (dipakai Worker)
 *
 * Pemakaian: node skrip/ambil-batas.mjs [berkas-geojson-BIG-lokal]
 *
 * Batas bersama antarkelurahan disederhanakan sekali per ruas, jadi tidak ada
 * celah atau tumpang tindih baru di antara dua kelurahan.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const GEOJSON = path.join(ROOT, 'data', 'administrasi-kendal.geojson');
const MODUL = path.join(ROOT, 'backend', 'src', 'wilayah.js');
const LAYANAN = 'https://geoservices.big.go.id/rbi/rest/services/BATASWILAYAH/BATAS_DESAKEL_AR/MapServer/0/query';
const KODE_KECAMATAN = '33.24.15';
const TOLERANSI_M = 4;
const M_PER_DERAJAT = 111320;

const WARNA = {
  Balok: '#d7defa', Bandengan: '#fbe8d6', Banyutowo: '#f6fcd8', Bugangin: '#bfb3fa', Candiroto: '#b8e7fa',
  Jetis: '#f9b3fc', Jotang: '#effcb6', 'Kalibuntu Wetan': '#b3fbd3', Karangsari: '#b8fdb3', Kebondalem: '#fab3d9',
  Ketapang: '#fad3f3', Langenharjo: '#fad1cd', Ngilir: '#b6cbfc', Pekauman: '#fdd1b2', Patukangan: '#dafaca',
  Pegulon: '#fbefb5', Sijeruk: '#e3c2fc', Sukodono: '#fbbbb2', Trompo: '#fbc2d8', Tunggulrejo: '#cffcef',
};

async function ambil() {
  if (process.argv[2]) return JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const url = LAYANAN + '?' + new URLSearchParams({
    where: `KDCPUM='${KODE_KECAMATAN}'`, outFields: '*', returnGeometry: 'true', outSR: '4326', f: 'geojson',
  });
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error('BIG HTTP ' + res.status);
  return res.json();
}

const fitur = ((await ambil()).features || []).filter((f) => f.properties.KDCPUM === KODE_KECAMATAN);
const nama = fitur.map((f) => f.properties.NAMOBJ).sort();
if (JSON.stringify(nama) !== JSON.stringify(Object.keys(WARNA).sort())) {
  throw new Error('Daftar kelurahan dari BIG tidak sesuai: ' + nama.join(', '));
}

// ---- Penyederhanaan per ruas bersama ----
const bulat = (p) => [Number(p[0].toFixed(6)), Number(p[1].toFixed(6))];
const kunci = (p) => p[0] + ',' + p[1];
const ring = [];
const wilayah = fitur.map((f) => {
  const g = f.geometry;
  const poligon = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map((p) =>
    p.map((r) => {
      const titik = r.map(bulat).filter((t, i, a) => !i || kunci(t) !== kunci(a[i - 1]));
      titik.pop(); // titik penutup
      ring.push(titik);
      return ring.length - 1;
    })
  );
  return { nama: f.properties.NAMOBJ, kode: f.properties.KDEPUM, luas: f.properties.LUASWH, poligon };
});

const pemilik = new Map();
ring.forEach((r, i) => r.forEach((t) => {
  const k = kunci(t);
  if (!pemilik.has(k)) pemilik.set(k, new Set());
  pemilik.get(k).add(i);
}));
const tanda = (t) => [...pemilik.get(kunci(t))].sort((a, b) => a - b).join('|');

function jarakKeRuas(p, a, b) {
  const kx = Math.cos((p[1] * Math.PI) / 180);
  const ax = a[0] * kx, bx = b[0] * kx, px = p[0] * kx;
  const dx = bx - ax, dy = b[1] - a[1];
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (p[1] - a[1]) * dy) / l)) : 0;
  return Math.hypot(px - ax - t * dx, p[1] - a[1] - t * dy) * M_PER_DERAJAT;
}
function rdp(t) {
  if (t.length < 3) return t;
  let maks = 0, di = 0;
  for (let i = 1; i < t.length - 1; i++) {
    const d = jarakKeRuas(t[i], t[0], t[t.length - 1]);
    if (d > maks) { maks = d; di = i; }
  }
  if (maks <= TOLERANSI_M) return [t[0], t[t.length - 1]];
  return rdp(t.slice(0, di + 1)).slice(0, -1).concat(rdp(t.slice(di)));
}
// Arah baku supaya dua kelurahan yang berbagi ruas mendapat hasil identik.
function rdpBaku(t) {
  const maju = kunci(t[0]) + '>' + kunci(t[1]);
  const mundur = kunci(t[t.length - 1]) + '>' + kunci(t[t.length - 2]);
  return maju <= mundur ? rdp(t) : rdp(t.slice().reverse()).reverse();
}
function sederhana(r) {
  const n = r.length;
  let simpul = [];
  for (let i = 0; i < n; i++) {
    const s = tanda(r[i]);
    if (s !== tanda(r[(i + 1) % n]) || s !== tanda(r[(i + n - 1) % n])) simpul.push(i);
  }
  if (simpul.length < 2) simpul = [0, Math.floor(n / 2)];
  const hasil = [];
  simpul.forEach((awal, k) => {
    const akhir = simpul[(k + 1) % simpul.length];
    const ruas = [];
    for (let i = awal; ; i = (i + 1) % n) {
      ruas.push(r[i]);
      if (i === akhir && ruas.length > 1) break;
    }
    hasil.push(...rdpBaku(ruas).slice(0, -1));
  });
  hasil.push(hasil[0]);
  return hasil;
}
const ringkas = ring.map(sederhana);

// ---- Titik label: titik dalam poligon yang paling jauh dari tepi ----
function dalamRing(r, x, y) {
  let d = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) d = !d;
  }
  return d;
}
function titikLabel(r) {
  const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let terbaik = null, jarak = -1;
  for (let i = 1; i < 40; i++) for (let j = 1; j < 40; j++) {
    const p = [x0 + ((x1 - x0) * i) / 40, y0 + ((y1 - y0) * j) / 40];
    if (!dalamRing(r, p[0], p[1])) continue;
    let d = Infinity;
    for (let k = 1; k < r.length; k++) d = Math.min(d, jarakKeRuas(p, r[k - 1], r[k]));
    if (d > jarak) { jarak = d; terbaik = p; }
  }
  return terbaik.map((v) => Number(v.toFixed(5)));
}

// ---- Tulis ----
const TANGGAL = new Date().toISOString().slice(0, 10);
wilayah.sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
let sx = 0, sy = 0, total = 0;
const features = wilayah.map((w) => {
  const koordinat = w.poligon.map((p) => p.map((i) => ringkas[i]));
  const terbesar = koordinat.map((p) => p[0]).sort((a, b) => b.length - a.length)[0];
  const label = titikLabel(terbesar);
  sx += label[0] * w.luas; sy += label[1] * w.luas; total += w.luas;
  return {
    type: 'Feature',
    properties: {
      id: w.nama.toLowerCase().replace(/\s+/g, '-'), nama: w.nama, kode: w.kode, warna: WARNA[w.nama],
      luas_km2: Number(w.luas.toFixed(3)), titik_label: label,
    },
    geometry: koordinat.length === 1
      ? { type: 'Polygon', coordinates: koordinat[0] }
      : { type: 'MultiPolygon', coordinates: koordinat },
  };
});
const pusat = [Number((sy / total).toFixed(5)), Number((sx / total).toFixed(5))];

fs.writeFileSync(GEOJSON, JSON.stringify({
  type: 'FeatureCollection',
  name: 'administrasi-kecamatan-kendal',
  judul: 'Batas kelurahan Kecamatan Kendal, Kabupaten Kendal',
  sumber: 'Badan Informasi Geospasial (BIG), batas wilayah administrasi desa/kelurahan edisi Juni 2026',
  sumber_url: 'https://geoservices.big.go.id/rbi/rest/services/BATASWILAYAH/BATAS_DESAKEL_AR/MapServer',
  metode: `Disederhanakan dengan toleransi ${TOLERANSI_M} m.`,
  catatan: 'Izin penggunaan ulang perlu dipastikan ke BIG sebelum situs dirilis.',
  diperbarui: TANGGAL,
  pusat,
  features,
}) + '\n');

fs.writeFileSync(MODUL,
  '// Dibuat oleh skrip/ambil-batas.mjs. Jangan disunting manual.\n' +
  '// Sumber: Badan Informasi Geospasial (BIG), edisi Juni 2026.\n' +
  '// Bentuk: [nama, [poligon: [ring: [bujur, lintang, bujur, lintang, ...]]]]\n' +
  'const DATA = [\n' +
  features.map((f) => {
    const p = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    return '  ' + JSON.stringify([f.properties.nama, p.map((x) => x.map((r) => r.flat()))]) + ',\n';
  }).join('') +
  '];\n\n' +
  `function dalamRing(r, x, y) {
  let dalam = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    if (r[i + 1] > y !== r[j + 1] > y && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) dalam = !dalam;
  }
  return dalam;
}

/** Nama kelurahan pada titik ini, atau '' bila di luar semua poligon. */
export function cariKelurahan(lat, lon) {
  for (const [nama, poligon] of DATA) {
    for (const [luar, ...lubang] of poligon) {
      if (dalamRing(luar, lon, lat) && !lubang.some((r) => dalamRing(r, lon, lat))) return nama;
    }
  }
  return '';
}

export const NAMA_KELURAHAN = DATA.map((d) => d[0]);
`);
console.log(`${features.length} kelurahan, ${ring.reduce((s, r) => s + r.length, 0)} -> ${ringkas.reduce((s, r) => s + r.length, 0)} titik, pusat ${pusat}`);
