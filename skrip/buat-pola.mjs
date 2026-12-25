#!/usr/bin/env node
/**
 * Membuat icons/pola-latar.svg (pola latar halaman) dari garis jalan utama dan
 * sungai OpenStreetMap yang sudah ada di data/. Tanpa jaringan.
 * Kepekatan diatur di style.css (body::before), bukan di sini.
 *
 * Pemakaian: node skrip/buat-pola.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUSAT = [110.2056008, -6.932664];
const RADIUS_M = 3000;
const SISI = 1200;
const TOLERANSI = 1.2; // satuan SVG

const M_LAT = 111320;
const M_LON = M_LAT * Math.cos((PUSAT[1] * Math.PI) / 180);
const skala = SISI / (2 * RADIUS_M);
const keSvg = ([lon, lat]) => [
  SISI / 2 + (lon - PUSAT[0]) * M_LON * skala,
  SISI / 2 - (lat - PUSAT[1]) * M_LAT * skala,
];

// Douglas-Peucker
function sederhanakan(p) {
  if (p.length < 3) return p;
  const [a, b] = [p[0], p[p.length - 1]];
  const pj = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let maks = 0;
  let idx = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const d = pj
      ? Math.abs((b[0] - a[0]) * (a[1] - p[i][1]) - (a[0] - p[i][0]) * (b[1] - a[1])) / pj
      : Math.hypot(p[i][0] - a[0], p[i][1] - a[1]);
    if (d > maks) [maks, idx] = [d, i];
  }
  if (maks <= TOLERANSI) return [a, b];
  return [...sederhanakan(p.slice(0, idx + 1)).slice(0, -1), ...sederhanakan(p.slice(idx))];
}

function jalur(berkas) {
  const gj = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', berkas), 'utf8'));
  return gj.features
    .flatMap(({ geometry: g }) =>
      g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' || g.type === 'Polygon' ? g.coordinates : []
    )
    .map((garis) => sederhanakan(garis.map(keSvg)))
    .map((garis) => 'M' + garis.map((t) => t.map(Math.round).join(' ')).join('L'))
    .join('');
}

const svg =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SISI} ${SISI}" preserveAspectRatio="xMidYMid slice" fill="none" stroke-linecap="round" stroke-linejoin="round">` +
  '<!-- Garis (c) OpenStreetMap contributors, ODbL 1.0 -->' +
  `<path stroke="#0B5E7A" stroke-width="5" d="${jalur('sungai.geojson')}"/>` +
  `<path stroke="#102A33" stroke-width="3" d="${jalur('jalan-utama.geojson')}"/></svg>\n`;
fs.writeFileSync(path.join(ROOT, 'icons', 'pola-latar.svg'), svg);
console.log(`icons/pola-latar.svg: ${(svg.length / 1024).toFixed(1)} KiB`);
