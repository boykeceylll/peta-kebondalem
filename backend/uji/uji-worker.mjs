// Uji logika Worker + skema D1 memakai SQLite bawaan Node (node:sqlite).
// Jalankan dari mana saja: node backend/uji/uji-worker.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { D1Lokal } from './d1-lokal.mjs';
import worker from '../src/index.js';
import { cariKelurahan } from '../src/wilayah.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRASI = fs.readFileSync(path.join(__dirname, '..', 'migrasi', '0001_lokasi_fleksibel.sql'), 'utf8');
const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');

// Skema produksi sebelum migrasi 0001 (untuk uji migrasi).
const SKEMA_LAMA = `
CREATE TABLE laporan (
  id TEXT PRIMARY KEY,
  jenis TEXT NOT NULL CHECK (jenis IN ('usul', 'koreksi')),
  judul TEXT NOT NULL,
  kategori TEXT NOT NULL DEFAULT '',
  deskripsi TEXT NOT NULL DEFAULT '',
  perubahan TEXT NOT NULL DEFAULT '',
  id_data TEXT NOT NULL DEFAULT '',
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  wilayah TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'baru'
    CHECK (status IN ('baru', 'terverifikasi', 'ditolak', 'kedaluwarsa')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip_hash TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_laporan_publik ON laporan (status, expires_at, created_at DESC);
CREATE INDEX idx_laporan_ip ON laporan (ip_hash, created_at);
`;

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

const db = new D1Lokal(SCHEMA);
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
    ['lat kosong tapi lon ada', { lat: null }],
    ['tanpa koordinat dan patokan', { lat: null, lon: null }],
    ['patokan hanya spasi', { lat: null, lon: null, location_text: '   ' }],
    ['patokan terlalu pendek', { lat: null, lon: null, location_text: 'ab' }],
    ['patokan >160', { location_text: 'x'.repeat(161) }],
    ['patokan bukan teks', { lat: null, lon: null, location_text: { a: 1 } }],
    ['metode asing', { location_method: 'satelit' }],
    ['akurasi negatif', { location_method: 'gps', accuracy_m: -1 }],
    ['akurasi teks', { location_method: 'gps', accuracy_m: '10' }],
    ['deskripsi >600', { deskripsi: 'x'.repeat(601) }],
    ['id_data aneh', { id_data: '<script>' }],
    ['kategori kejadian asing', { jenis: 'kejadian', kategori: 'gempa' }],
    ['kejadian tanpa kategori', { jenis: 'kejadian', kategori: '' }],
    ['kejadian memakai label, bukan id', { jenis: 'kejadian', kategori: 'Kebakaran' }],
    ['kejadian lainnya tanpa keterangan', { jenis: 'kejadian', kategori: 'lainnya', deskripsi: ' ' }],
    ['kejadian dengan cara fasilitas', { jenis: 'kejadian', kategori: 'banjir', location_method: 'fasilitas' }],
    ['kejadian tanpa lokasi', { jenis: 'kejadian', kategori: 'banjir', lat: null, lon: null }],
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

  // 9f) Pemberitahuan Telegram
  {
    const TOKEN = '123456:token-bot-uji';
    const envTg = Object.assign({}, env, {
      TELEGRAM_BOT_TOKEN: TOKEN,
      TELEGRAM_CHAT_ID: '42',
      ADMIN_URL: 'https://contoh.example/admin',
    });
    const kiriman = [];
    const log = [];
    let balas = async () => new Response('{"ok":true}');
    const warnAsli = console.warn;
    globalThis.fetch = async (url, init) => {
      kiriman.push({ url: String(url), isi: JSON.parse(init.body) });
      return balas(url);
    };
    console.warn = (...x) => log.push(x.join(' '));
    let n = 0;
    const lapor = (e, ubah, ctx) =>
      worker.fetch(
        new Request(API + '/api/laporan', {
          method: 'POST',
          headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.' + ++n },
          body: JSON.stringify(laporanSah(ubah)),
        }),
        e,
        ctx
      );
    try {
      assert.equal((await lapor(env)).status, 201);
      assert.equal((await lapor(Object.assign({}, envTg, { TELEGRAM_CHAT_ID: '' }))).status, 201);
      assert.equal(kiriman.length, 0);
      cek(true, 'tanpa secret lengkap tidak menghubungi Telegram');

      assert.equal((await lapor(envTg, { deskripsi: 'Air <b>naik</b>' })).status, 201);
      assert.equal(kiriman.length, 1);
      assert.equal(kiriman[0].url, 'https://api.telegram.org/bot' + TOKEN + '/sendMessage');
      const isi = kiriman[0].isi;
      assert.equal(isi.chat_id, '42');
      assert.ok(!('parse_mode' in isi));
      for (const t of ['Posyandu RW 1', 'Air <b>naik</b>', 'Kebondalem', 'mlat=-6.932700&mlon=110.205600', envTg.ADMIN_URL]) {
        assert.ok(isi.text.includes(t), 'pesan memuat ' + t);
      }
      assert.ok(!isi.text.includes('192.0.2.') && !isi.text.includes(env.ADMIN_TOKEN));
      cek(true, 'pesan Telegram berisi laporan, tanpa IP');

      await lapor(envTg, { lat: null, lon: null, location_text: 'depan balai desa' });
      assert.ok(kiriman[1].isi.text.includes('depan balai desa') && !kiriman[1].isi.text.includes('openstreetmap'));
      cek(true, 'pesan laporan patokan tanpa tautan peta');

      assert.equal((await lapor(envTg, { lat: -7.5 })).status, 400);
      assert.equal(kiriman.length, 2);
      cek(true, 'laporan yang ditolak tidak dikabarkan');

      balas = async () => new Response('{"ok":false}', { status: 401 });
      assert.equal((await lapor(envTg)).status, 201);
      balas = async (url) => { throw new Error('gagal ' + url); };
      assert.equal((await lapor(envTg)).status, 201);
      assert.equal(log.length, 2);
      assert.ok(!log.join().includes(TOKEN));
      cek(true, 'Telegram gagal: laporan tetap tersimpan, token tidak masuk log');

      // Respons tidak menunggu Telegram.
      let lepas;
      const tertunda = [];
      balas = () => new Promise((ok) => { lepas = () => ok(new Response('{}')); });
      assert.equal((await lapor(envTg, {}, { waitUntil: (p) => tertunda.push(p) })).status, 201);
      assert.equal(tertunda.length, 1);
      lepas();
      await tertunda[0];
      cek(true, 'respons dikirim tanpa menunggu Telegram');
    } finally {
      globalThis.fetch = fetchAsli;
      console.warn = warnAsli;
    }
  }

  // 9b) Empat cara pilih lokasi
  const cara = [
    ['gps', { location_method: 'gps', accuracy_m: 12.6 }, { location_method: 'gps', accuracy_m: 13, lat: -6.9327 }],
    ['peta', { location_method: 'peta', accuracy_m: 5 }, { location_method: 'peta', accuracy_m: null, lat: -6.9327 }],
    ['fasilitas', { location_method: 'fasilitas', id_data: 'way/1149014674' }, { location_method: 'fasilitas', lat: -6.9327 }],
    ['patokan', { lat: null, lon: null, wilayah: '', location_method: 'patokan', location_text: 'depan gang <b>mushola</b>' },
      { location_method: 'patokan', lat: null, lon: null, wilayah: '', location_text: 'depan gang <b>mushola</b>' }],
    ['klien lama tanpa metode', {}, { location_method: 'peta', location_text: '', lat: -6.9327 }],
  ];
  for (const [i, [nama, ubah, harap]] of cara.entries()) {
    res = await panggil(env, '/api/laporan', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.' + (50 + i) },
      body: laporanSah({ judul: 'Cara ' + nama, ...ubah }),
    });
    assert.equal(res.status, 201, nama);
    const kirim = (await res.json()).item;
    const daftar = await (await panggil(env, '/api/laporan', { headers: { Origin: ORIGIN } })).json();
    const baca = daftar.items.find((x) => x.id === kirim.id);
    for (const [k, v] of Object.entries(harap)) {
      assert.equal(kirim[k], v, nama + ' kirim ' + k);
      assert.equal(baca[k], v, nama + ' baca ' + k);
    }
    cek(true, 'cara lokasi: ' + nama);
  }

  // 9a) Kejadian: masa tampil per kategori, judul, dan kelurahan ditentukan server
  const JAM = { banjir: 12, kebakaran: 6, macet: 2, kecelakaan: 4, 'jalan-rusak': 168, 'pohon-tumbang': 12, 'listrik-padam': 6, 'lampu-jalan-mati': 168, sampah: 72, lainnya: 24 };
  for (const [i, [kategori, jam]] of Object.entries(JAM).entries()) {
    res = await panggil(env, '/api/laporan', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.' + (100 + i) },
      body: { jenis: 'kejadian', kategori, deskripsi: kategori === 'lainnya' ? 'Tiang miring' : '', judul: 'palsu', perubahan: 'palsu',
        id_data: 'palsu', wilayah: 'Kebondalem', expires_at: '2099-01-01T00:00:00Z', lat: -6.8965, lon: 110.2092, location_method: 'peta' },
    });
    assert.equal(res.status, 201, kategori);
    const it = (await res.json()).item;
    assert.equal((Date.parse(it.expires_at) - Date.parse(it.created_at)) / 3600000, jam, 'masa tampil ' + kategori);
    assert.equal(it.jenis, 'kejadian');
    assert.equal(it.kategori, kategori);
    assert.equal(it.status, 'baru');
    assert.notEqual(it.judul, 'palsu');
    assert.equal(it.perubahan, '');
    assert.equal(it.wilayah, 'Balok', 'kelurahan dari poligon, bukan dari klien');
    cek(true, 'kejadian ' + kategori + ' tampil ' + jam + ' jam');
  }
  for (const [i, [nama, lat, lon, harap]] of [
    ['pusat Kebondalem', -6.932664, 110.2056008, 'Kebondalem'],
    ['Bandengan', -6.8986, 110.21534, 'Bandengan'],
    ['Patebon (tetangga)', -6.925, 110.1805, 'di luar Kecamatan Kendal'],
  ].entries()) {
    res = await panggil(env, '/api/laporan', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.' + (120 + i) },
      body: { jenis: 'kejadian', kategori: 'macet', lat, lon, location_method: 'peta' },
    });
    assert.equal((await res.json()).item.wilayah, harap, nama);
    cek(true, 'kelurahan: ' + nama);
  }

  // Poligon Worker harus sama dengan poligon situs.
  const batas = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'administrasi-kendal.geojson'), 'utf8'));
  assert.equal(batas.features.length, 20);
  for (const f of batas.features) {
    const [lon, lat] = f.properties.titik_label;
    assert.equal(cariKelurahan(lat, lon), f.properties.nama);
  }
  cek(true, 'titik label 20 kelurahan cocok');

  // Batas kirim juga berlaku untuk laporan tanpa koordinat.
  const ipPatokan = { Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.70' };
  const status = [];
  for (let i = 0; i < 4; i++) {
    res = await panggil(env, '/api/laporan', {
      method: 'POST',
      headers: ipPatokan,
      body: laporanSah({ lat: null, lon: null, location_text: 'depan balai desa' }),
    });
    status.push(res.status);
  }
  assert.deepEqual(status, [201, 201, 201, 429]);
  cek(true, 'rate limit berlaku untuk laporan patokan');

  // 9c) Migrasi 0001 dari skema lama
  const lamaDb = new DatabaseSync(':memory:');
  lamaDb.exec(SKEMA_LAMA);
  const isi = lamaDb.prepare(
    "INSERT INTO laporan (id, jenis, judul, deskripsi, id_data, lat, lon, status, created_at, updated_at, expires_at, ip_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  );
  const STATUS = ['baru', 'terverifikasi', 'ditolak', 'kedaluwarsa'];
  for (let i = 0; i < 25; i++) {
    isi.run('lama-' + i, i % 2 ? 'usul' : 'koreksi', "Judul 'kutip' " + i, 'baris 1\nbaris 2', '', -6.93 - i / 10000, 110.2 + i / 10000,
      STATUS[i % 4], '2026-12-2' + (i % 6) + 'T00:00:00.000Z', '2026-12-25T00:00:00.000Z', '2027-01-01T00:00:00.000Z', 'h' + i);
  }
  const KOLOM_LAMA = 'id, jenis, judul, kategori, deskripsi, perubahan, id_data, lat, lon, wilayah, status, created_at, updated_at, expires_at, ip_hash';
  const potret = () => JSON.stringify(lamaDb.prepare('SELECT ' + KOLOM_LAMA + ' FROM laporan ORDER BY id').all());
  const sebelumMigrasi = potret();
  lamaDb.exec(MIGRASI);
  assert.equal(lamaDb.prepare('SELECT COUNT(*) AS n FROM laporan').get().n, 25);
  assert.equal(potret(), sebelumMigrasi, 'isi baris lama harus sama persis');
  cek(true, 'migrasi menjaga 25 baris dan isinya');
  assert.throws(() => lamaDb.exec(MIGRASI), /duplicate column/);
  assert.equal(potret(), sebelumMigrasi);
  cek(true, 'migrasi kedua ditolak tanpa mengubah data');
  // Hasil migrasi setara dengan schema.sql (kolom, tipe, NOT NULL, indeks).
  const bentuk = (d) => JSON.stringify([
    d.prepare('PRAGMA table_info(laporan)').all(),
    d.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name").all(),
  ]);
  assert.equal(bentuk(lamaDb), bentuk(db.db));
  assert.throws(() => lamaDb.exec("UPDATE laporan SET lat = NULL, lon = NULL WHERE id = 'lama-1'"), /CHECK/);
  cek(true, 'skema hasil migrasi sama dengan schema.sql');
  lamaDb.exec("UPDATE laporan SET jenis = 'kejadian' WHERE id = 'lama-2'");
  assert.throws(() => lamaDb.exec("UPDATE laporan SET jenis = 'asing' WHERE id = 'lama-2'"), /CHECK/);
  cek(true, 'hasil migrasi menerima jenis kejadian');
  // Worker lama (INSERT tanpa kolom baru) tetap bisa menulis setelah migrasi.
  isi.run('lama-sesudah', 'usul', 'Dari Worker lama', '', '', -6.93, 110.2, 'baru', 'x', 'x', 'x', 'h');
  cek(true, 'Worker lama tetap bisa menyimpan setelah migrasi');
  lamaDb.close();

  // 9d) Daftar admin
  const admin = (ip, token, q, e) =>
    panggil(e || env, '/api/admin/laporan' + (q || ''), {
      headers: Object.assign({ Origin: ORIGIN, 'CF-Connecting-IP': ip }, token ? { Authorization: 'Bearer ' + token } : {}),
    });
  const T = env.ADMIN_TOKEN;
  res = await admin('198.51.100.1', '');
  assert.equal(res.status, 401);
  assert.ok(!('items' in (await res.json())));
  cek(true, 'daftar admin tanpa token -> 401 tanpa data');
  res = await admin('198.51.100.1', 'salah');
  assert.equal(res.status, 403);
  assert.ok(!('items' in (await res.json())));
  cek(true, 'daftar admin token salah -> 403 tanpa data');
  res = await panggil(env, '/api/admin/laporan', { headers: { Origin: 'https://situs-jahat.example', Authorization: 'Bearer ' + T } });
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
  cek(true, 'daftar admin origin asing ditolak walau token benar');
  res = await admin('198.51.100.1', T, '?status=ditolak');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  const teksAdmin = await res.text();
  assert.ok(!/ip_hash|id_data|203\.0\.113/.test(teksAdmin), 'hash IP tidak boleh dikirim');
  assert.ok(!teksAdmin.includes(T));
  data = JSON.parse(teksAdmin);
  assert.ok(data.items.some((i) => i.id === idPertama) && data.items.every((i) => i.status === 'ditolak'));
  for (const s of ['baru', 'terverifikasi', 'ditolak']) {
    assert.equal(data.jumlah[s], db.db.prepare('SELECT COUNT(*) AS n FROM laporan WHERE status = ?').get(s).n);
  }
  cek(true, 'daftar ditolak dan jumlah tiap status benar, tanpa hash IP');
  for (const q of ['?status=semua', '?sesudah=%27%20OR%201=1']) {
    assert.equal((await admin('198.51.100.1', T, q)).status, 400);
    cek(true, 'daftar admin menolak ' + q);
  }
  // Semua halaman digabung = semua baris, tanpa dobel, walau created_at kembar.
  const kembar = new Date().toISOString();
  for (let i = 0; i < 7; i++) {
    db.db.prepare("INSERT INTO laporan (id, jenis, judul, lat, lon, status, created_at, updated_at, expires_at) VALUES (?, 'usul', 'Kembar', -6.93, 110.2, 'baru', ?, ?, ?)")
      .run('kembar-000' + i, kembar, kembar, kembar);
  }
  const terkumpul = [];
  let sesudah = '';
  do {
    data = await (await admin('198.51.100.1', T, '?limit=3' + (sesudah ? '&sesudah=' + encodeURIComponent(sesudah) : ''))).json();
    terkumpul.push(...data.items.map((i) => i.id));
    sesudah = data.berikutnya;
  } while (sesudah);
  assert.equal(terkumpul.length, data.jumlah.baru);
  assert.equal(new Set(terkumpul).size, terkumpul.length);
  cek(true, 'halaman daftar admin lengkap tanpa baris dobel');
  assert.equal((await panggil(env, '/api/admin/laporan', { method: 'POST', body: {} })).status, 405);
  cek(true, 'POST ke daftar admin -> 405');

  // 9e) Batas token salah: terkunci setelah 5 kali, juga untuk token benar dan PATCH.
  const catatanLog = [];
  const logAsli = [console.log, console.warn, console.error];
  console.log = console.warn = console.error = (...x) => catatanLog.push(x.join(' '));
  const jamAsli = Date.now;
  try {
    for (let i = 0; i < 5; i++) assert.equal((await admin('198.51.100.9', 'tebakan-' + i)).status, 403);
    res = await admin('198.51.100.9', T);
    assert.equal(res.status, 429);
    assert.ok(Number(res.headers.get('Retry-After')) > 500);
    data = await res.json();
    assert.ok(data.tunggu_detik > 500 && !('items' in data));
    res = await panggil(env, '/api/laporan/' + idKedua, {
      method: 'PATCH',
      headers: { Origin: ORIGIN, 'CF-Connecting-IP': '198.51.100.9', Authorization: 'Bearer ' + T },
      body: { status: 'ditolak' },
    });
    assert.equal(res.status, 429);
    assert.equal(db.db.prepare('SELECT status FROM laporan WHERE id = ?').get(idKedua).status, 'terverifikasi');
    assert.equal((await admin('198.51.100.10', T)).status, 200);
    Date.now = () => jamAsli() + 11 * 60000;
    assert.equal((await admin('198.51.100.9', T)).status, 200);
    Date.now = jamAsli;
    for (const ujung of ['1', '2', '3', '4', '5']) await admin('2001:db8:1:2::' + ujung, 'salah');
    assert.equal((await admin('2001:db8:1:2:ffff::9', T)).status, 429);
    assert.equal((await admin('2001:db8:1:3::1', T)).status, 200);
    // Binding ADMIN_LIMITER: jatah habis menolak sebelum token dibandingkan.
    const pakai = [];
    const envBatas = Object.assign({}, env, {
      ADMIN_LIMITER: { async limit(o) { pakai.push(o); return { success: pakai.length < 4 }; } },
    });
    assert.equal((await admin('198.51.100.20', T, '', envBatas)).status, 200);
    assert.equal((await admin('198.51.100.20', 'salah', '', envBatas)).status, 403);
    assert.equal((await admin('198.51.100.20', T, '', envBatas)).status, 429);
    assert.deepEqual(pakai.map((p) => p.delta || 1), [1, 1, 5, 1]);
    assert.ok(!JSON.stringify(pakai).includes('198.51.100.20'));
    const envRusak = Object.assign({}, env, { ADMIN_LIMITER: { async limit() { throw new Error('mati'); } } });
    assert.equal((await admin('198.51.100.21', 'salah', '', envRusak)).status, 403);
  } finally {
    Date.now = jamAsli;
    [console.log, console.warn, console.error] = logAsli;
  }
  cek(true, 'token salah 5 kali mengunci alamat itu, lalu terbuka lagi');
  cek(true, 'satu blok IPv6 dihitung satu pengunjung');
  cek(true, 'ADMIN_LIMITER menolak sebelum token dibandingkan');
  assert.ok(!catatanLog.join().includes(T) && !catatanLog.join().includes('tebakan'));
  cek(true, 'token tidak pernah masuk log');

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
