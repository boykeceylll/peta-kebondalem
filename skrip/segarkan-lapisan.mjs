#!/usr/bin/env node
/**
 * Ambil lapisan peta: sungai & jalan utama dari OpenStreetMap (Overpass API),
 * plus batas perkiraan Kelurahan Kebondalem (radius 1 km; OSM belum memiliki
 * batas resmi kelurahan ini).
 *
 * Data © OpenStreetMap contributors, ODbL 1.0.
 * Pemakaian: node skrip/segarkan-lapisan.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'data');

const PUSAT = [-6.932664, 110.2056008]; // [lat, lon]
const OVERPASS = 'https://overpass-api.de/api/interpreter';
const RADIUS_SUNGAI_M = 2500;
const RADIUS_JALAN_M = 1800;
const RADIUS_BATAS_M = 1000;

async function overpass(query) {
  const res = await fetch(OVERPASS, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'peta-kebondalem/1.0 (proyek pribadi)',
    },
    body: new URLSearchParams({ data: query }),
  });
  if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
  return res.json();
}

function lineFeatures(elements, jenisKey) {
  const features = [];
  for (const el of elements || []) {
    if (el.type !== 'way' || !Array.isArray(el.geometry)) continue;
    const coords = el.geometry
      .filter((p) => typeof p.lat === 'number' && typeof p.lon === 'number')
      .map((p) => [Number(p.lon.toFixed(6)), Number(p.lat.toFixed(6))]);
    if (coords.length < 2) continue;
    const t = el.tags || {};
    const props = { nama: t.name || '', jenis: t[jenisKey] || '' };
    if (jenisKey === 'highway') props.kelas = t.highway || '';
    features.push({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } });
  }
  return { type: 'FeatureCollection', features };
}

function circlePolygon([lat, lon], radiusM, steps = 72) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const coords = [];
  for (let i = 0; i <= steps; i++) {
    const brng = toRad((360 * i) / steps);
    const lat1 = toRad(lat);
    const lon1 = toRad(lon);
    const dr = radiusM / R;
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(dr) + Math.cos(lat1) * Math.sin(dr) * Math.cos(brng));
    const lon2 = lon1 + Math.atan2(Math.sin(brng) * Math.sin(dr) * Math.cos(lat1), Math.cos(dr) - Math.sin(lat1) * Math.sin(lat2));
    coords.push([Number(toDeg(lon2).toFixed(6)), Number(toDeg(lat2).toFixed(6))]);
  }
  return coords;
}

const sungaiQuery = `[out:json][timeout:40];
way["waterway"~"^(river|stream|canal|drain)$"](around:${RADIUS_SUNGAI_M},${PUSAT[0]},${PUSAT[1]});
out geom;`;

const jalanQuery = `[out:json][timeout:40];
way["highway"~"^(trunk|primary|secondary|tertiary)$"](around:${RADIUS_JALAN_M},${PUSAT[0]},${PUSAT[1]});
out geom;`;

const [sungaiRaw, jalanRaw] = await Promise.all([overpass(sungaiQuery), overpass(jalanQuery)]);

const sungai = lineFeatures(sungaiRaw.elements, 'waterway');
const jalan = lineFeatures(jalanRaw.elements, 'highway');

const batas = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        nama: 'Batas perkiraan Kelurahan Kebondalem (radius 1 km)',
        catatan: 'Perkiraan, bukan batas resmi. OpenStreetMap belum memiliki batas kelurahan ini.',
      },
      geometry: { type: 'Polygon', coordinates: [circlePolygon(PUSAT, RADIUS_BATAS_M)] },
    },
  ],
};

fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(path.join(DATA, 'sungai.geojson'), JSON.stringify(sungai) + '\n');
fs.writeFileSync(path.join(DATA, 'jalan-utama.geojson'), JSON.stringify(jalan) + '\n');
fs.writeFileSync(path.join(DATA, 'batas-perkiraan.geojson'), JSON.stringify(batas) + '\n');

console.log(`sungai.geojson: ${sungai.features.length} garis`);
console.log(`jalan-utama.geojson: ${jalan.features.length} garis`);
console.log('batas-perkiraan.geojson: 1 poligon (radius 1 km)');
