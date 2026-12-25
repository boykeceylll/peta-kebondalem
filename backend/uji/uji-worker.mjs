// Uji logika Worker + skema D1 memakai SQLite bawaan Node (node:sqlite).
// Jalankan dari mana saja: node backend/uji/uji-worker.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');

class Pernyataan {
  constructor(db, sql) {
    this.db = db;
    this.sql = sql;
    this.args = [];
  }
  bind(...args) {
    this.args = args.map((v) => (v === undefined ? null : v));
    return this;
  }
  async first() {
    const row = this.db.prepare(this.sql).get(...this.args);
    return row === undefined ? null : row;
  }
  async all() {
    const results = this.db.prepare(this.sql).all(...this.args);
    return { success: true, results };
  }
  async run() {
    const info = this.db.prepare(this.sql).run(...this.args);
    return { success: true, meta: { changes: Number(info.changes) } };
  }
}

class D1Lokal {
  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.db.exec(SCHEMA);
  }
  prepare(sql) {
    return new Pernyataan(this.db, sql);
  }
  tutup() {
    this.db.close();
  }
}

const ORIGIN = 'http://127.0.0.1:8080';
const API = 'https://laporan.contoh.workers.dev';

function envDasar(db) {
  return {
    DB: db,
    ALLOWED_ORIGINS: ORIGIN + ',https://peta-kebondalem.pages.dev',
    ADMIN_TOKEN: 'token-admin-uji-yang-panjang-sekali',
    IP_HASH_SALT: 'garam-uji-lokal',
    LAPORAN_TTL_JAM: '48',
    RATE_LIMIT_JENDELA_MENIT: '10',
    RATE_LIMIT_MAKS_JENDELA: '3',
    RATE_LIMIT_MAKS_HARI: '15',
    TURNSTILE_REQUIRED: 'false',
  };
}

function panggil(env, pathname, opsi) {
  const o = opsi || {};
  const headers = Object.assign({}, o.headers || {});
  const init = { method: o.method || 'GET', headers };
  if (o.body !== undefined) {
    init.body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body);
    if (!('Content-Type' in headers)) headers['Content-Type'] = 'application/json';
  }
  return worker.fetch(new Request(API + pathname, init), env);
}

function laporanSah(ubah) {
  return Object.assign(
    {
      jenis: 'usul',
      judul: 'Posyandu RW 1',
      kategori: 'Kesehatan',
      deskripsi: 'Usul posyandu baru dekat balai RW.',
      perubahan: '',
      lat: -6.9327,
      lon: 110.2056,
      wilayah: 'Kebondalem',
    },
    ubah || {}
  );
}

const db = new D1Lokal();
const env = envDasar(db);
let lulus = 0;
function cek(kondisi, pesan) {
  assert.ok(kondisi, pesan);
  lulus++;
}

try {
  // 1) CORS preflight & origin
  let res = await panggil(env, '/api/laporan', {
    method: 'OPTIONS',
    headers: { Origin: ORIGIN },
  });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.ok((res.headers.get('Access-Control-Allow-Methods') || '').includes('PATCH'));
  cek(true, 'preflight origin diizinkan');

  res = await panggil(env, '/api/laporan', {
    method: 'OPTIONS',
    headers: { Origin: 'https://situs-jahat.example' },
  });
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
  cek(true, 'preflight origin asing ditolak');

  res = await panggil(env, '/', { headers: { Origin: ORIGIN } });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).layanan, 'laporan-warga-kebondalem');
  cek(true, 'root info API');

  // 2) GET awal kosong + no-store
  res = await panggil(env, '/api/laporan', { headers: { Origin: ORIGIN } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  let data = await res.json();
  assert.deepEqual(data.items, []);
  cek(true, 'daftar awal kosong');

  // 3) Validasi POST
  const ip1 = { Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.10' };

  res = await panggil(env, '/api/laporan', {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'text/plain' }, ip1),
    body: JSON.stringify(laporanSah()),
  });
  assert.equal(res.status, 415);
  cek(true, 'tolak content-type bukan JSON');

  res = await panggil(env, '/api/laporan', {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, ip1),
    body: '{tidak valid',
  });
  assert.equal(res.status, 400);
  cek(true, 'tolak JSON rusak');

  for (const [nama, ubah] of [
    ['jenis asing', { jenis: 'lain' }],
    ['judul pendek', { judul: 'a' }],
    ['lat di luar Kendal', { lat: -7.5 }],
    ['lon di luar Kendal', { lon: 111.5 }],
    ['lat string', { lat: '-6.93' }],
    ['lat NaN', { lat: null }],
    ['deskripsi >600', { deskripsi: 'x'.repeat(601) }],
    ['id_data aneh', { id_data: '<script>' }],
    ['wilayah >40', { wilayah: 'x'.repeat(41) }],
  ]) {
    res = await panggil(env, '/api/laporan', {
      method: 'POST',
      headers: ip1,
      body: laporanSah(ubah),
    });
    assert.equal(res.status, 400, nama + ' harus 400, dapat ' + res.status);
    cek(true, 'tolak ' + nama);
  }

  res = await panggil(env, '/api/laporan', {
    method: 'POST',
    headers: ip1,
    body: laporanSah({ deskripsi: 'x'.repeat(9000) }),
  });
  assert.equal(res.status, 413);
  cek(true, 'tolak body terlalu besar');

  res = await panggil(env, '/api/laporan', {
    method: 'POST',
    headers: { Origin: 'https://situs-jahat.example', 'CF-Connecting-IP': '203.0.113.10' },
    body: laporanSah(),
  });
  assert.equal(res.status, 403);
  cek(true, 'tolak POST origin asing');

  // 4) POST sah -> status baru, tanpa IP/hash, kadaluwarsa ~48 jam
  const sebelum = Date.now();
  res = await panggil(env, '/api/laporan', { method: 'POST', headers: ip1, body: laporanSah() });
  assert.equal(res.status, 201);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  const teksPost = await res.text();
  assert.ok(!teksPost.includes('203.0.113.10'), 'IP mentah tidak boleh muncul');
  assert.ok(!teksPost.includes('ip_hash'), 'ip_hash tidak boleh muncul');
  assert.ok(!teksPost.includes('garam-uji'), 'garam tidak boleh muncul');
  data = JSON.parse(teksPost);
  assert.equal(data.item.status, 'baru');
  assert.equal(data.item.sumber, 'warga');
  assert.equal(data.item.jenis, 'usul');
  assert.equal(data.item.judul, 'Posyandu RW 1');
  assert.equal(data.item.wilayah, 'Kebondalem');
  assert.ok(/^[0-9a-f-]{36}$/i.test(data.item.id));
  const selisihJam = (Date.parse(data.item.expires_at) - Date.parse(data.item.created_at)) / 3600000;
  assert.ok(Math.abs(selisihJam - 48) < 0.01, 'TTL 48 jam: ' + selisihJam);
  assert.ok(Date.parse(data.item.expires_at) > sebelum);
  const idPertama = data.item.id;
  cek(true, 'POST sah tersimpan status baru');

  // 5) GET publik berisi laporan aktif tanpa bocoran
  res = await panggil(env, '/api/laporan', { headers: { Origin: ORIGIN } });
  assert.equal(res.status, 200);
  const teksGet = await res.text();
  assert.ok(!teksGet.includes('203.0.113.10'));
  assert.ok(!teksGet.includes('ip_hash'));
  data = JSON.parse(teksGet);
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].id, idPertama);
  assert.ok(data.server_time);
  cek(true, 'GET publik memuat laporan tanpa data rahasia');

  // 6) Rate limit: 3 laporan per jendela per hash IP
  for (let i = 0; i < 2; i++) {
    res = await panggil(env, '/api/laporan', {
      method: 'POST',
      headers: ip1,
      body: laporanSah({ judul: 'Laporan tambahan ' + (i + 1) }),
    });
    assert.equal(res.status, 201, 'laporan ke-' + (i + 2));
  }
  res = await panggil(env, '/api/laporan', { method: 'POST', headers: ip1, body: laporanSah() });
  assert.equal(res.status, 429);
  assert.ok(Number(res.headers.get('Retry-After')) >= 60);
  cek(true, 'rate limit 429 per IP');

  // IP lain tetap boleh
  const ip2 = { Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.20' };
  res = await panggil(env, '/api/laporan', {
    method: 'POST',
    headers: ip2,
    body: laporanSah({ jenis: 'koreksi', judul: 'Jam buka keliru', perubahan: 'Jam buka atau telepon berubah', id_data: 'osm-123' }),
  });
  assert.equal(res.status, 201);
  data = await res.json();
  const idKedua = data.item.id;
  assert.equal(data.item.jenis, 'koreksi');
  assert.equal(data.item.perubahan, 'Jam buka atau telepon berubah');
  cek(true, 'IP lain tidak terkena limit & laporan koreksi tersimpan');

  // 7) Moderasi admin
  res = await panggil(env, '/api/laporan/' + idPertama, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: { status: 'ditolak' },
  });
  assert.equal(res.status, 401);
  cek(true, 'PATCH tanpa token -> 401');

  res = await panggil(env, '/api/laporan/' + idPertama, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-salah' },
    body: { status: 'ditolak' },
  });
  assert.equal(res.status, 403);
  cek(true, 'PATCH token salah -> 403');

  res = await panggil(env, '/api/laporan/' + idPertama, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.ADMIN_TOKEN },
    body: { status: 'ngawur' },
  });
  assert.equal(res.status, 400);
  cek(true, 'PATCH status ngawur -> 400');

  res = await panggil(env, '/api/laporan/tidak-ada-1234', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.ADMIN_TOKEN },
    body: { status: 'ditolak' },
  });
  assert.equal(res.status, 404);
  cek(true, 'PATCH id tidak ada -> 404');

  res = await panggil(env, '/api/laporan/' + idPertama, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.ADMIN_TOKEN },
    body: { status: 'ditolak' },
  });
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.item.status, 'ditolak');
  assert.ok(!('ip_hash' in data.item));
  cek(true, 'admin dapat menolak laporan');

  res = await panggil(env, '/api/laporan/' + idKedua, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.ADMIN_TOKEN },
    body: { status: 'terverifikasi' },
  });
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.item.status, 'terverifikasi');
  cek(true, 'admin dapat memverifikasi laporan');

  res = await panggil(env, '/api/laporan', { headers: { Origin: ORIGIN } });
  data = await res.json();
  const idsPublik = data.items.map((i) => i.id);
  assert.ok(!idsPublik.includes(idPertama), 'laporan ditolak tidak tampil publik');
  assert.ok(idsPublik.includes(idKedua), 'laporan terverifikasi tampil publik');
  assert.equal(data.items.find((i) => i.id === idKedua).status, 'terverifikasi');
  cek(true, 'filter status publik bekerja');

  // 8) Laporan kedaluwarsa tidak dikembalikan
  const lewat = new Date(Date.now() - 3600000).toISOString();
  const lampau = new Date(Date.now() - 2 * 3600000).toISOString();
  db.db
    .prepare(
      "INSERT INTO laporan (id, jenis, judul, kategori, deskripsi, perubahan, id_data, lat, lon, wilayah, status, created_at, updated_at, expires_at, ip_hash) VALUES (?, 'usul', 'Sudah lewat', '', '', '', '', -6.93, 110.20, '', 'baru', ?, ?, ?, 'hash-lama')"
    )
    .run('laporan-kedaluwarsa-1', lampau, lampau, lewat);
  res = await panggil(env, '/api/laporan', { headers: { Origin: ORIGIN } });
  data = await res.json();
  assert.ok(!data.items.some((i) => i.id === 'laporan-kedaluwarsa-1'));
  cek(true, 'laporan kedaluwarsa tersaring');

  // 9) Turnstile wajib: gagal tertutup bila secret belum ada; verifikasi via siteverify
  const envTurnstile = Object.assign({}, env, { TURNSTILE_REQUIRED: 'true' });
  res = await panggil(envTurnstile, '/api/laporan', {
    method: 'POST',
    headers: { Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.30' },
    body: laporanSah(),
  });
  assert.equal(res.status, 503);
  cek(true, 'Turnstile wajib tanpa secret -> 503');

  const fetchAsli = globalThis.fetch;
  const panggilanSiteverify = [];
  let jawabanTurnstile = true;
  globalThis.fetch = async (url, init) => {
    panggilanSiteverify.push({ url: String(url), init });
    return new Response(JSON.stringify({ success: jawabanTurnstile }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    const envTs = Object.assign({}, env, { TURNSTILE_SECRET: 'secret-uji-turnstile' });
    res = await panggil(envTs, '/api/laporan', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.31' },
      body: laporanSah({ judul: 'Tanpa token turnstile' }),
    });
    assert.equal(res.status, 400);
    cek(true, 'Turnstile tanpa token -> 400');

    jawabanTurnstile = false;
    res = await panggil(envTs, '/api/laporan', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.32' },
      body: laporanSah({ judul: 'Token ditolak', turnstileToken: 'token-palsu' }),
    });
    assert.equal(res.status, 403);
    cek(true, 'Turnstile gagal -> 403');

    jawabanTurnstile = true;
    res = await panggil(envTs, '/api/laporan', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.33' },
      body: laporanSah({ judul: 'Token benar', turnstileToken: 'token-ok' }),
    });
    assert.equal(res.status, 201);
    assert.ok(panggilanSiteverify.some((p) => p.url.includes('challenges.cloudflare.com/turnstile/v0/siteverify')));
    cek(true, 'Turnstile lolos -> 201');
  } finally {
    globalThis.fetch = fetchAsli;
  }

  // 10) Cron pembersihan
  const lama = new Date(Date.now() - 10 * 86400000).toISOString();
  db.db
    .prepare(
      "INSERT INTO laporan (id, jenis, judul, kategori, deskripsi, perubahan, id_data, lat, lon, wilayah, status, created_at, updated_at, expires_at, ip_hash) VALUES (?, 'usul', 'Lama', '', '', '', '', -6.93, 110.20, '', 'baru', ?, ?, ?, 'h')"
    )
    .run('laporan-lama-1', lama, lama, lama);
  const lamaTolak = new Date(Date.now() - 40 * 86400000).toISOString();
  db.db
    .prepare(
      "INSERT INTO laporan (id, jenis, judul, kategori, deskripsi, perubahan, id_data, lat, lon, wilayah, status, created_at, updated_at, expires_at, ip_hash) VALUES (?, 'usul', 'Tolak lama', '', '', '', '', -6.93, 110.20, '', 'ditolak', ?, ?, ?, 'h')"
    )
    .run('laporan-tolak-lama-1', lamaTolak, lamaTolak, new Date(Date.now() + 86400000).toISOString());
  await worker.scheduled({}, env, { waitUntil(p) { return p; } });
  const sisa = db.db.prepare('SELECT id FROM laporan').all().map((r) => r.id);
  assert.ok(!sisa.includes('laporan-lama-1'));
  assert.ok(!sisa.includes('laporan-tolak-lama-1'));
  assert.ok(sisa.includes(idKedua));
  cek(true, 'cron membersihkan baris lama');

  console.log('SEMUA UJI BACKEND LULUS (' + lulus + ' pemeriksaan)');
} finally {
  db.tutup();
}
