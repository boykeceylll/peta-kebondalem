#!/usr/bin/env node
/**
 * Menyiapkan folder dist/ siap deploy: hanya file runtime situs (tanpa .git,
 * backup, skrip, atau konfigurasi deploy). Dipakai Netlify, Cloudflare Pages,
 * GitHub Actions, atau lokal.
 *
 * Pemakaian: node skrip/siapkan-deploy.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

const FILES = [
  'index.html',
  'admin.html',
  'admin.css',
  'admin.js',
  'style.css',
  'app.js',
  'peta2d.js',
  'motion.js',
  'config.js',
  'manifest.webmanifest',
  'sw.js',
  '_headers',
  '.nojekyll',
];
const DIRS = ['bahasa', 'data', 'fonts', 'icons', 'vendor/maplibre', 'vendor/leaflet', 'vendor/hls'];

function countFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).reduce((n, entry) => {
    const p = path.join(dir, entry.name);
    return n + (entry.isDirectory() ? countFiles(p) : 1);
  }, 0);
}

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

function copyItem(rel) {
  const src = path.join(ROOT, rel);
  const dest = path.join(DIST, rel);
  if (!fs.existsSync(src)) throw new Error('File/dir tidak ditemukan: ' + rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, {
    recursive: true,
    // Cadangan lokal (*.bak, *.bak-TANGGAL) tidak boleh ikut terbit.
    filter: (asal) => !/\.bak(-|$)/.test(path.basename(asal)),
  });
}

FILES.forEach(copyItem);
DIRS.forEach(copyItem);

// Pastikan semua aset yang di-cache service worker ikut tersalin.
const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const assets = [...sw.matchAll(/['"]\.\/([^'"]+)['"]/g)].map((m) => m[1]);
const uniq = [...new Set(assets)];
const missing = uniq.filter((rel) => !fs.existsSync(path.join(DIST, rel)));
if (missing.length) {
  throw new Error('Aset sw.js belum ada di dist/: ' + missing.join(', '));
}

console.log(
  `dist/ siap deploy: ${countFiles(DIST)} file, ${uniq.length} aset sw.js terverifikasi.`
);
