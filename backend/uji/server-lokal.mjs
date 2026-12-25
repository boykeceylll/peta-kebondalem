// Situs + API laporan di komputer/HP sendiri, untuk mencoba form laporan.
// Data hanya di memori dan hilang saat dihentikan. Tidak menyentuh produksi.
//
//   node backend/uji/server-lokal.mjs          -> http://127.0.0.1:8787
//   ADMIN_TOKEN=token-uji-lokal node backend/uji/server-lokal.mjs   -> /admin bisa dicoba
//   (pakai token karangan, jangan token asli)
//   PORT=9000 BATAS=3 node backend/uji/server-lokal.mjs
//
// BATAS = laporan per 10 menit (bawaan lokal 100 agar mudah mencoba; produksi 3).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../src/index.js';
import { D1Lokal } from './d1-lokal.mjs';

const SINI = path.dirname(fileURLToPath(import.meta.url));
const SITUS = path.resolve(SINI, '..', '..');
const PORT = Number(process.env.PORT || 8787);
const BATAS = String(process.env.BATAS || 100);
// Hanya berkas situs yang dilayani (bukan .git, backend, skrip, dll.).
const BOLEH = /^\/(?:(?:index\.html|admin\.html|admin\.css|admin\.js|style\.css|app\.js|peta2d\.js|motion\.js|config\.js|sw\.js|manifest\.webmanifest)|(?:bahasa|data|fonts|icons|vendor)\/[\w./-]+)$/;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

const env = {
  DB: new D1Lokal(fs.readFileSync(path.join(SINI, '..', 'schema.sql'), 'utf8')),
  ALLOWED_ORIGINS: `http://127.0.0.1:${PORT},http://localhost:${PORT}`,
  ADMIN_TOKEN: process.env.ADMIN_TOKEN || '',
  IP_HASH_SALT: 'lokal',
  RATE_LIMIT_MAKS_JENDELA: BATAS,
  RATE_LIMIT_MAKS_HARI: String(Math.max(15, Number(BATAS))),
};

async function layaniApi(req, res) {
  const potongan = [];
  for await (const p of req) potongan.push(p);
  const headers = { ...req.headers, 'cf-connecting-ip': '127.0.0.1' };
  const body = potongan.length ? Buffer.concat(potongan) : undefined;
  const hasil = await worker.fetch(
    new Request(`http://127.0.0.1:${PORT}${req.url}`, { method: req.method, headers, body }),
    env
  );
  res.writeHead(hasil.status, Object.fromEntries(hasil.headers));
  res.end(Buffer.from(await hasil.arrayBuffer()));
}

function layaniBerkas(req, res) {
  let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (rel === '/') rel = '/index.html';
  if (rel === '/admin') rel = '/admin.html'; // seperti Cloudflare Pages
  const berkas = path.join(SITUS, rel);
  if (!BOLEH.test(rel) || !berkas.startsWith(SITUS + path.sep) || !fs.existsSync(berkas) || !fs.statSync(berkas).isFile()) {
    res.writeHead(404).end('Tidak ditemukan');
    return;
  }
  let isi = fs.readFileSync(berkas);
  if (rel === '/config.js') {
    // Arahkan form ke API lokal, bukan produksi.
    isi = isi + '\nwindow.PETA_CONFIG.laporanApiUrl = window.location.origin;\nwindow.PETA_CONFIG.turnstileSiteKey = "";\n';
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(berkas)] || 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(isi);
}

http
  .createServer((req, res) => {
    const kerja = req.url.startsWith('/api/') ? layaniApi(req, res) : Promise.resolve().then(() => layaniBerkas(req, res));
    kerja.catch((err) => {
      console.error(err);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  })
  .listen(PORT, '127.0.0.1', () => {
    console.log(`Buka http://127.0.0.1:${PORT} (laporan hanya tersimpan di memori, bukan produksi)`);
  });
