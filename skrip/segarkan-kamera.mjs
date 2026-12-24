// Segarkan daftar kamera publik resmi di data/kamera.json.
// Sumber resmi:
//  - Dashboard CCTV Kabupaten Kendal: https://cctv.kendalkab.go.id/
//  - Pantau Semar (CCTV Kota Semarang): https://pantausemar.semarangkota.go.id/
// Jalankan dari akar proyek: node skrip/segarkan-kamera.mjs
// Hanya kamera milik instansi resmi yang tercantum di kedua sumber tersebut.
import { writeFileSync } from 'node:fs';

const KENDAL_BASE = 'https://cctv.kendalkab.go.id';
const SEMARANG_BASE = 'https://pantausemar.semarangkota.go.id';
const HEADERS = { 'User-Agent': 'peta-kebondalem/1.0 (peta fasilitas publik)' };

// Koordinat perkiraan pusat kawasan dari OpenStreetMap (bukan titik kamera presisi).
// Kamera tanpa nama lokasi tidak diberi koordinat agar tidak menyesatkan.
const KENDAL_INFO = {
  'Kamera 1 - CCTV Cepiring Arah Jakarta': {
    nama: 'CCTV Cepiring — arah Jakarta',
    lat: -6.925096,
    lon: 110.152373,
    catatan: 'Koordinat perkiraan kawasan Cepiring, bukan titik kamera presisi.',
  },
  'Kamera 2 - CCTV Cepiring Arah Semarang': {
    nama: 'CCTV Cepiring — arah Semarang',
    lat: -6.925096,
    lon: 110.152373,
    catatan: 'Koordinat perkiraan kawasan Cepiring, bukan titik kamera presisi.',
  },
  'Kamera 4 - CCTV Purin Arah Jakarta': {
    nama: 'CCTV Purin — arah Jakarta',
    lat: -6.922095,
    lon: 110.182509,
    catatan: 'Titik di lampu merah Simpang Tiga Purin dekat Tirto Arum dan SMK Kendal (koordinat persimpangan OpenStreetMap).',
  },
  'Kamera 5 - CCTV Purin Arah Semarang': {
    nama: 'CCTV Purin — arah Semarang',
    lat: -6.922095,
    lon: 110.182509,
    catatan: 'Titik di lampu merah Simpang Tiga Purin dekat Tirto Arum dan SMK Kendal (koordinat persimpangan OpenStreetMap).',
  },
  'Kamera 3': { nama: 'Kamera 3 — Dashboard CCTV Kab. Kendal' },
  'Kamera 6': { nama: 'Kamera 6 — Dashboard CCTV Kab. Kendal' },
};

function ekstrakArray(html, namaVar) {
  const marker = 'var ' + namaVar + ' = ';
  const start = html.indexOf(marker);
  if (start < 0) throw new Error('Variabel ' + namaVar + ' tidak ditemukan di halaman.');
  let i = start + marker.length;
  while (/\s/.test(html[i])) i++;
  if (html[i] !== '[') throw new Error('Nilai ' + namaVar + ' bukan array JSON.');
  let depth = 0;
  let dalamString = false;
  let escape = false;
  for (let j = i; j < html.length; j++) {
    const c = html[j];
    if (dalamString) {
      if (escape) escape = false;
      else if (c === '\\') escape = true;
      else if (c === '"') dalamString = false;
      continue;
    }
    if (c === '"') dalamString = true;
    else if (c === '[') depth++;
    else if (c === ']') {
      depth--;
      if (depth === 0) return JSON.parse(html.slice(i, j + 1));
    }
  }
  throw new Error('Array ' + namaVar + ' tidak lengkap.');
}

async function ambil(url) {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error('HTTP ' + res.status + ' untuk ' + url);
  return res.text();
}

function kameraKendal(json) {
  const cameras = Array.isArray(json) ? json : json && Array.isArray(json.cameras) ? json.cameras : [];
  if (!cameras.length) throw new Error('Daftar kamera Kendal kosong.');
  const items = [];
  for (const cam of cameras) {
    const streamUrl = cam.stream_url ? KENDAL_BASE + (cam.stream_url.startsWith('/') ? '' : '/') + cam.stream_url : '';
    const info = KENDAL_INFO[cam.name] || { nama: (cam.name || cam.id) + ' — Dashboard CCTV Kab. Kendal' };
    const jenis = cam.type === 'rtsp_snapshot' ? 'snapshot' : 'mjpeg';
    if (!/^https:\/\//.test(streamUrl)) continue;
    const item = {
      nama: info.nama,
      pengelola: 'Pemerintah Kabupaten Kendal',
      area: 'Kab. Kendal',
      jenis,
      url: streamUrl,
      halaman: KENDAL_BASE + '/',
      izin: 'Publikasi resmi Dashboard CCTV Kab. Kendal',
    };
    if (typeof info.lat === 'number' && typeof info.lon === 'number') {
      item.lat = info.lat;
      item.lon = info.lon;
    }
    if (info.catatan) item.catatan = info.catatan;
    items.push(item);
  }
  return items;
}

function kameraSemarang(cctvs) {
  if (!Array.isArray(cctvs) || !cctvs.length) throw new Error('Daftar kamera Semarang kosong.');
  const items = [];
  for (const c of cctvs) {
    const lat = parseFloat(c.lat);
    const lon = parseFloat(c.lng);
    const links = Array.isArray(c.links) ? c.links : [];
    for (const link of links) {
      if (!link || !/^https:\/\//.test(link.url || '')) continue;
      const item = {
        nama: link.name || c.owner_name || 'Kamera Kota Semarang',
        pengelola: link.owner_name || 'Pemerintah Kota Semarang',
        area: 'Kota Semarang',
        jenis: 'hls',
        url: link.url,
        halaman: SEMARANG_BASE + '/',
        izin: 'Publikasi resmi Pantau Semar (Pemerintah Kota Semarang)',
      };
      if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
        item.lat = lat;
        item.lon = lon;
      }
      items.push(item);
    }
  }
  return items;
}

const [kendalJson, semarangHtml] = await Promise.all([
  ambil(KENDAL_BASE + '/api/cameras').then((s) => JSON.parse(s)),
  ambil(SEMARANG_BASE + '/'),
]);
const semarangCctvs = ekstrakArray(semarangHtml, 'cctvs');
const items = kameraKendal(kendalJson).concat(kameraSemarang(semarangCctvs));
if (items.length < 10) throw new Error('Jumlah kamera terlalu sedikit (' + items.length + '); data tidak ditulis.');

const data = {
  meta: {
    judul: 'Kamera publik resmi',
    catatan:
      'Hanya kamera milik desa/instansi yang resmi dipublikasikan dan boleh disematkan/ditautkan. Jangan menambah CCTV pribadi, stream yang dibobol, atau kamera yang memantau orang tanpa izin.',
    sumber: [
      { nama: 'Dashboard CCTV Kabupaten Kendal', url: KENDAL_BASE + '/' },
      { nama: 'Pantau Semar — CCTV Online Kota Semarang', url: SEMARANG_BASE + '/' },
    ],
    diperbarui: new Date().toISOString().slice(0, 10),
    format: {
      nama: 'Nama lokasi kamera (wajib)',
      pengelola: 'Instansi/desa pemilik kamera',
      area: 'Opsional: wilayah tampil, mis. "Kab. Kendal" atau "Kota Semarang"',
      jenis: 'youtube | gambar | snapshot | mjpeg | hls | tautan',
      url: 'URL https: YouTube, gambar, snapshot jpg/png/webp, stream MJPEG, playlist HLS .m3u8, atau halaman resmi untuk jenis tautan',
      halaman: 'Opsional: URL halaman resmi kamera',
      lat: 'Opsional: lintang (angka)',
      lon: 'Opsional: bujur (angka)',
      izin: 'Opsional: catatan izin/sumber publikasi',
      catatan: 'Opsional: keterangan tambahan, mis. koordinat perkiraan',
    },
  },
  items,
};

writeFileSync('data/kamera.json', JSON.stringify(data, null, 2) + '\n');
const hitung = items.reduce((acc, item) => {
  acc[item.area] = (acc[item.area] || 0) + 1;
  return acc;
}, {});
console.log('data/kamera.json ditulis:', items.length, 'kamera', JSON.stringify(hitung));
