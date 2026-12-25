/**
 * Backend laporan warga Kecamatan Kendal.
 * Cloudflare Workers Free + D1 Free — tanpa dependensi npm.
 *
 * Endpoint:
 *   GET   /api/laporan        daftar laporan aktif (baru/terverifikasi, belum kedaluwarsa)
 *   POST  /api/laporan        kirim laporan kejadian atau koreksi data (status awal: baru)
 *   PATCH /api/laporan/:id    moderasi admin (Bearer ADMIN_TOKEN)
 *
 * Prinsip keamanan:
 * - Validasi ketat input & batas koordinat Kecamatan Kendal. Lokasi wajib berupa
 *   koordinat, patokan (location_text), atau keduanya.
 * - Judul kejadian, masa tampil, dan nama kelurahan ditentukan server, bukan klien.
 * - CORS hanya origin yang terdaftar di ALLOWED_ORIGINS (tanpa wildcard).
 * - IP tidak pernah disimpan/dikembalikan; hanya hash SHA-256 bergaram untuk rate limit.
 * - Kontak/IP_hash tidak pernah ikut respons publik maupun admin.
 * - Secret hanya dari Worker Secret/Variable (jangan ditaruh di kode/config publik).
 */

import { cariKelurahan } from './wilayah.js';

// Kotak kasar di sekitar kecamatan. Titik di dalam kotak tetapi di luar semua
// poligon kelurahan diterima dan ditandai LUAR_KECAMATAN.
const BOUNDS_KENDAL = {
  minLat: -6.961,
  maxLat: -6.878,
  minLon: 110.18,
  maxLon: 110.243,
};
const LUAR_KECAMATAN = 'di luar Kecamatan Kendal';
// Kategori kejadian dan masa tampilnya (jam).
const KEJADIAN = new Map([
  ['banjir', { label: 'Banjir atau rob', jam: 12 }],
  ['kebakaran', { label: 'Kebakaran', jam: 6 }],
  ['macet', { label: 'Jalan macet', jam: 2 }],
  ['kecelakaan', { label: 'Kecelakaan', jam: 4 }],
  ['jalan-rusak', { label: 'Jalan rusak', jam: 7 * 24 }],
  ['pohon-tumbang', { label: 'Pohon tumbang', jam: 12 }],
  ['listrik-padam', { label: 'Listrik padam', jam: 6 }],
  ['lampu-jalan-mati', { label: 'Lampu jalan mati', jam: 7 * 24 }],
  ['sampah', { label: 'Sampah menumpuk', jam: 3 * 24 }],
  ['lainnya', { label: 'Kejadian lain', jam: 24 }],
]);
const JENIS_SAH = new Set(['kejadian', 'usul', 'koreksi']);
const METODE_SAH = new Set(['gps', 'peta', 'fasilitas', 'patokan']);
const MAKS_PATOKAN = 160;
const MAKS_AKURASI_M = 100000;
const STATUS_ADMIN_SAH = new Set(['baru', 'terverifikasi', 'ditolak', 'kedaluwarsa']);
const MAKS_BODY_BYTE = 8192;
const TTL_JAM_BAWAAN = 48;

function jawab(data, status, headers) {
  const h = new Headers(headers || {});
  if (!h.has('Content-Type')) h.set('Content-Type', 'application/json; charset=utf-8');
  h.set('Cache-Control', 'no-store');
  h.set('X-Content-Type-Options', 'nosniff');
  return new Response(JSON.stringify(data), { status: status || 200, headers: h });
}

function corsUntuk(request, env) {
  const origin = request.headers.get('Origin') || '';
  const daftar = String(env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(function (s) { return s.trim(); })
    .filter(Boolean);
  if (!origin) return { ok: true, headers: {} };
  if (!daftar.includes(origin)) return { ok: false, headers: { Vary: 'Origin' } };
  return {
    ok: true,
    headers: {
      'Access-Control-Allow-Origin': origin,
      Vary: 'Origin',
    },
  };
}

function intVar(nilai, bawaan, min, maks) {
  const n = parseInt(String(nilai == null ? '' : nilai), 10);
  if (!Number.isFinite(n)) return bawaan;
  return Math.min(maks, Math.max(min, n));
}

function teksBersih(nilai, maks, opsi) {
  const opt = opsi || {};
  if (nilai == null) nilai = '';
  if (typeof nilai !== 'string') return null;
  let s = nilai.replace(/\r\n?/g, '\n');
  if (!opt.multiline) s = s.replace(/[\t\n]+/g, ' ');
  // Buang karakter kontrol (kecuali newline untuk deskripsi multi-baris).
  s = s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
  s = s.trim();
  if (s.length > maks) return null;
  if (opt.min && s.length < opt.min) return null;
  return s;
}

function barisPublik(row) {
  return {
    id: String(row.id),
    jenis: String(row.jenis),
    judul: String(row.judul || ''),
    kategori: String(row.kategori || ''),
    deskripsi: String(row.deskripsi || ''),
    perubahan: String(row.perubahan || ''),
    // Number(null) = 0, jadi koordinat kosong harus tetap null.
    lat: row.lat == null ? null : Number(row.lat),
    lon: row.lon == null ? null : Number(row.lon),
    location_text: String(row.location_text || ''),
    location_method: String(row.location_method || ''),
    accuracy_m: row.accuracy_m == null ? null : Number(row.accuracy_m),
    wilayah: String(row.wilayah || ''),
    status: String(row.status),
    sumber: 'warga',
    created_at: String(row.created_at),
    expires_at: String(row.expires_at),
  };
}

async function sha256Hex(teks) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(teks)));
  return Array.from(new Uint8Array(buf))
    .map(function (b) { return b.toString(16).padStart(2, '0'); })
    .join('');
}

async function samaAman(a, b) {
  const [ha, hb] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
  if (ha.length !== hb.length) return false;
  let beda = 0;
  for (let i = 0; i < ha.length; i++) beda |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  return beda === 0;
}

async function verifikasiTurnstile(secret, token, ip) {
  try {
    const body = new URLSearchParams({ secret, response: token, remoteip: ip });
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(8000),
    });
    const data = await res.json();
    return !!(data && data.success === true);
  } catch (err) {
    console.warn('[laporan] verifikasi Turnstile gagal dihubungi');
    return false;
  }
}

async function daftarLaporan(env, url, cors) {
  if (!env.DB) return jawab({ ok: false, error: 'Database belum dikonfigurasi.' }, 503, cors);
  const limit = intVar(url.searchParams.get('limit'), 100, 1, 100);
  const now = new Date().toISOString();
  const hasil = await env.DB.prepare(
    "SELECT id, jenis, judul, kategori, deskripsi, perubahan, lat, lon, location_text, location_method, accuracy_m, wilayah, status, created_at, expires_at " +
      "FROM laporan WHERE status IN ('baru', 'terverifikasi') AND expires_at > ? " +
      'ORDER BY created_at DESC LIMIT ?'
  )
    .bind(now, limit)
    .all();
  const items = ((hasil && hasil.results) || []).map(barisPublik);
  return jawab({ ok: true, server_time: now, jumlah: items.length, items }, 200, cors);
}

// Lokasi laporan: koordinat lengkap, patokan, atau keduanya.
function periksaLokasi(body) {
  const patokan = teksBersih(body.location_text, MAKS_PATOKAN);
  if (patokan === null) return { error: 'Patokan maksimal ' + MAKS_PATOKAN + ' karakter.' };
  if (patokan && patokan.length < 3) return { error: 'Patokan minimal 3 karakter.' };

  const metodeInput = body.location_method == null ? '' : body.location_method;
  if (metodeInput !== '' && !METODE_SAH.has(metodeInput)) return { error: 'Cara pilih lokasi tidak dikenal.' };

  if (body.lat == null && body.lon == null) {
    if (!patokan) return { error: 'Pilih titik lokasi atau tulis patokan.' };
    return { lat: null, lon: null, patokan, metode: 'patokan', akurasi: null };
  }

  const { lat, lon } = body;
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { error: 'Koordinat tidak valid.' };
  }
  if (lat < BOUNDS_KENDAL.minLat || lat > BOUNDS_KENDAL.maxLat || lon < BOUNDS_KENDAL.minLon || lon > BOUNDS_KENDAL.maxLon) {
    return { error: 'Titik terlalu jauh dari Kecamatan Kendal.' };
  }

  // Klien lama tidak mengirim cara pilih; titiknya selalu berasal dari peta.
  const metode = metodeInput === '' || metodeInput === 'patokan' ? 'peta' : metodeInput;
  let akurasi = null;
  if (metode === 'gps' && body.accuracy_m != null) {
    const a = body.accuracy_m;
    if (typeof a !== 'number' || !Number.isFinite(a) || a < 0 || a > MAKS_AKURASI_M) {
      return { error: 'Akurasi lokasi tidak valid.' };
    }
    akurasi = Math.round(a);
  }
  return { lat, lon, patokan, metode, akurasi };
}

async function kirimLaporan(request, env, cors) {
  if (!env.DB) return jawab({ ok: false, error: 'Database belum dikonfigurasi.' }, 503, cors);

  const ct = (request.headers.get('Content-Type') || '').toLowerCase();
  if (!ct.startsWith('application/json')) {
    return jawab({ ok: false, error: 'Content-Type harus application/json.' }, 415, cors);
  }
  const panjangHeader = Number(request.headers.get('Content-Length') || 0);
  if (panjangHeader > MAKS_BODY_BYTE) {
    return jawab({ ok: false, error: 'Isi laporan terlalu besar.' }, 413, cors);
  }

  let raw = '';
  try {
    raw = await request.text();
  } catch (err) {
    return jawab({ ok: false, error: 'Gagal membaca isi permintaan.' }, 400, cors);
  }
  if (new TextEncoder().encode(raw).length > MAKS_BODY_BYTE) {
    return jawab({ ok: false, error: 'Isi laporan terlalu besar.' }, 413, cors);
  }

  let body;
  try {
    body = JSON.parse(raw);
  } catch (err) {
    return jawab({ ok: false, error: 'Format JSON tidak valid.' }, 400, cors);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jawab({ ok: false, error: 'Format laporan tidak valid.' }, 400, cors);
  }

  const jenis = typeof body.jenis === 'string' ? body.jenis.trim().toLowerCase() : '';
  if (!JENIS_SAH.has(jenis)) {
    return jawab({ ok: false, error: 'Jenis laporan tidak dikenal.' }, 400, cors);
  }

  const kategori = teksBersih(body.kategori == null ? '' : body.kategori, 60);
  if (kategori === null) {
    return jawab({ ok: false, error: 'Kategori maksimal 60 karakter.' }, 400, cors);
  }
  const kejadian = jenis === 'kejadian' ? KEJADIAN.get(kategori) : null;
  if (jenis === 'kejadian' && !kejadian) {
    return jawab({ ok: false, error: 'Kategori kejadian tidak dikenal.' }, 400, cors);
  }
  const judul = kejadian ? kejadian.label : teksBersih(body.judul, 120, { min: 3 });
  if (!judul) {
    return jawab({ ok: false, error: 'Nama tempat wajib diisi (3–120 karakter).' }, 400, cors);
  }
  const deskripsi = teksBersih(body.deskripsi == null ? '' : body.deskripsi, 600, { multiline: true });
  if (deskripsi === null) {
    return jawab({ ok: false, error: 'Keterangan maksimal 600 karakter.' }, 400, cors);
  }
  if (kategori === 'lainnya' && kejadian && deskripsi.length < 5) {
    return jawab({ ok: false, error: 'Tulis keterangan kejadiannya (minimal 5 huruf).' }, 400, cors);
  }
  // Kolom khusus koreksi data tidak dipakai di laporan kejadian.
  const perubahan = teksBersih(kejadian || body.perubahan == null ? '' : body.perubahan, 80);
  if (perubahan === null) {
    return jawab({ ok: false, error: 'Jenis perubahan maksimal 80 karakter.' }, 400, cors);
  }

  let idData = '';
  if (!kejadian && body.id_data != null && body.id_data !== '') {
    if (typeof body.id_data !== 'string' || !/^[A-Za-z0-9_.:/-]{1,80}$/.test(body.id_data)) {
      return jawab({ ok: false, error: 'ID data tidak valid.' }, 400, cors);
    }
    idData = body.id_data;
  }

  const lokasi = periksaLokasi(body);
  if (lokasi.error) return jawab({ ok: false, error: lokasi.error }, 400, cors);
  const { lat, lon, patokan, metode, akurasi } = lokasi;
  if (kejadian && metode === 'fasilitas') {
    return jawab({ ok: false, error: 'Cara pilih lokasi tidak dikenal.' }, 400, cors);
  }
  // Kosong bila hanya patokan; nama dari klien diabaikan.
  const wilayah = lat === null ? '' : cariKelurahan(lat, lon) || LUAR_KECAMATAN;

  const ip = (request.headers.get('CF-Connecting-IP') || '0.0.0.0').trim() || '0.0.0.0';

  // Turnstile: wajib bila secret tersedia atau TURNSTILE_REQUIRED=true (gagal tertutup).
  const secretTurnstile = String(env.TURNSTILE_SECRET || '').trim();
  const wajibTurnstile =
    !!secretTurnstile || String(env.TURNSTILE_REQUIRED || '').toLowerCase() === 'true';
  if (wajibTurnstile) {
    if (!secretTurnstile) {
      return jawab(
        { ok: false, kode: 'konfigurasi', error: 'Verifikasi Turnstile belum dikonfigurasi di server.' },
        503,
        cors
      );
    }
    const token = typeof body.turnstileToken === 'string' ? body.turnstileToken.trim() : '';
    if (!token || token.length > 2048) {
      return jawab(
        { ok: false, kode: 'turnstile', error: 'Selesaikan verifikasi Turnstile terlebih dahulu.' },
        400,
        cors
      );
    }
    const lolos = await verifikasiTurnstile(secretTurnstile, token, ip);
    if (!lolos) {
      return jawab(
        { ok: false, kode: 'turnstile', error: 'Verifikasi Turnstile gagal atau kedaluwarsa. Coba lagi.' },
        403,
        cors
      );
    }
  }

  // Rate limit per hash IP (IP mentah tidak disimpan).
  const nowMs = Date.now();
  const garam = String(env.IP_HASH_SALT || 'peta-kebondalem-dev');
  const ipHash = await sha256Hex(ip + '|' + garam);
  const jendelaMenit = intVar(env.RATE_LIMIT_JENDELA_MENIT, 10, 1, 1440);
  const maksJendela = intVar(env.RATE_LIMIT_MAKS_JENDELA, 3, 1, 100);
  const maksHari = intVar(env.RATE_LIMIT_MAKS_HARI, 15, 1, 1000);
  const awalJendela = new Date(nowMs - jendelaMenit * 60000).toISOString();
  const awalHari = new Date(nowMs - 86400000).toISOString();
  const hitung = await env.DB.prepare(
    'SELECT COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS jendela, COUNT(*) AS hari ' +
      'FROM laporan WHERE ip_hash = ? AND created_at >= ?'
  )
    .bind(awalJendela, ipHash, awalHari)
    .first();
  if ((hitung && Number(hitung.jendela) >= maksJendela) || (hitung && Number(hitung.hari) >= maksHari)) {
    return jawab(
      {
        ok: false,
        kode: 'batas',
        error: 'Terlalu banyak laporan dari perangkat ini. Coba lagi beberapa menit lagi.',
      },
      429,
      Object.assign({}, cors, { 'Retry-After': String(Math.max(60, jendelaMenit * 60)) })
    );
  }

  const ttlJam = kejadian ? kejadian.jam : intVar(env.LAPORAN_TTL_JAM, TTL_JAM_BAWAAN, 1, 168);
  const id = crypto.randomUUID();
  const created = new Date(nowMs).toISOString();
  const expires = new Date(nowMs + ttlJam * 3600000).toISOString();

  await env.DB.prepare(
    'INSERT INTO laporan ' +
      '(id, jenis, judul, kategori, deskripsi, perubahan, id_data, lat, lon, location_text, location_method, accuracy_m, ' +
      'wilayah, status, created_at, updated_at, expires_at, ip_hash) ' +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'baru', ?, ?, ?, ?)"
  )
    .bind(id, jenis, judul, kategori, deskripsi, perubahan, idData, lat, lon, patokan, metode, akurasi, wilayah, created, created, expires, ipHash)
    .run();

  return jawab(
    {
      ok: true,
      pesan: 'Laporan tersimpan dengan status baru (belum diverifikasi).',
      item: barisPublik({
        id,
        jenis,
        judul,
        kategori,
        deskripsi,
        perubahan,
        lat,
        lon,
        location_text: patokan,
        location_method: metode,
        accuracy_m: akurasi,
        wilayah,
        status: 'baru',
        created_at: created,
        expires_at: expires,
      }),
    },
    201,
    cors
  );
}

async function moderasiLaporan(request, env, cors, id) {
  if (!env.DB) return jawab({ ok: false, error: 'Database belum dikonfigurasi.' }, 503, cors);

  const adminToken = String(env.ADMIN_TOKEN || '');
  if (!adminToken) {
    return jawab({ ok: false, kode: 'konfigurasi', error: 'Moderasi belum dikonfigurasi.' }, 503, cors);
  }
  const auth = request.headers.get('Authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  if (!m) {
    return jawab(
      { ok: false, error: 'Butuh token admin (Authorization: Bearer ...).' },
      401,
      Object.assign({}, cors, { 'WWW-Authenticate': 'Bearer' })
    );
  }
  if (!(await samaAman(m[1].trim(), adminToken))) {
    return jawab({ ok: false, error: 'Token admin salah.' }, 403, cors);
  }

  const ct = (request.headers.get('Content-Type') || '').toLowerCase();
  if (!ct.startsWith('application/json')) {
    return jawab({ ok: false, error: 'Content-Type harus application/json.' }, 415, cors);
  }
  let body;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length > 2048) {
      return jawab({ ok: false, error: 'Isi permintaan terlalu besar.' }, 413, cors);
    }
    body = JSON.parse(raw);
  } catch (err) {
    return jawab({ ok: false, error: 'Format JSON tidak valid.' }, 400, cors);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jawab({ ok: false, error: 'Format permintaan tidak valid.' }, 400, cors);
  }
  const status = typeof body.status === 'string' ? body.status.trim().toLowerCase() : '';
  if (!STATUS_ADMIN_SAH.has(status)) {
    return jawab(
      { ok: false, error: 'Status harus salah satu: baru, terverifikasi, ditolak, kedaluwarsa.' },
      400,
      cors
    );
  }

  const now = new Date().toISOString();
  const hasil = await env.DB.prepare('UPDATE laporan SET status = ?, updated_at = ? WHERE id = ?')
    .bind(status, now, id)
    .run();
  const changes = Number((hasil && hasil.meta && hasil.meta.changes) || 0);
  if (!changes) {
    return jawab({ ok: false, error: 'Laporan tidak ditemukan.' }, 404, cors);
  }
  const row = await env.DB.prepare(
    'SELECT id, jenis, judul, kategori, deskripsi, perubahan, lat, lon, location_text, location_method, accuracy_m, wilayah, status, created_at, expires_at ' +
      'FROM laporan WHERE id = ?'
  )
    .bind(id)
    .first();
  return jawab({ ok: true, item: row ? barisPublik(row) : null }, 200, cors);
}

async function bersihkanLaporan(env) {
  if (!env || !env.DB) return;
  const batasKedaluwarsa = new Date(Date.now() - 7 * 86400000).toISOString();
  const batasTolak = new Date(Date.now() - 30 * 86400000).toISOString();
  await env.DB.prepare(
    "DELETE FROM laporan WHERE expires_at < ? OR (status = 'ditolak' AND updated_at < ?)"
  )
    .bind(batasKedaluwarsa, batasTolak)
    .run();
}

export default {
  async fetch(request, env) {
    const corsInfo = corsUntuk(request, env);
    if (!corsInfo.ok) {
      return jawab({ ok: false, error: 'Origin tidak diizinkan.' }, 403, corsInfo.headers);
    }
    const cors = corsInfo.headers;

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: Object.assign({}, cors, {
          'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
          'Access-Control-Max-Age': '86400',
          Vary: 'Origin',
        }),
      });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    try {
      if (path === '/' || path === '/api') {
        return jawab(
          {
            ok: true,
            layanan: 'laporan-warga-kebondalem',
            endpoints: {
              daftar: 'GET /api/laporan',
              kirim: 'POST /api/laporan',
              moderasi: 'PATCH /api/laporan/:id',
            },
          },
          200,
          cors
        );
      }

      if (path === '/api/laporan') {
        if (request.method === 'GET') return await daftarLaporan(env, url, cors);
        if (request.method === 'POST') return await kirimLaporan(request, env, cors);
        return jawab({ ok: false, error: 'Metode tidak didukung.' }, 405, Object.assign({}, cors, { Allow: 'GET, POST, OPTIONS' }));
      }

      const cocok = /^\/api\/laporan\/([A-Za-z0-9-]{8,64})$/.exec(path);
      if (cocok) {
        if (request.method === 'PATCH') return await moderasiLaporan(request, env, cors, cocok[1]);
        return jawab({ ok: false, error: 'Metode tidak didukung.' }, 405, Object.assign({}, cors, { Allow: 'PATCH, OPTIONS' }));
      }

      return jawab({ ok: false, error: 'Endpoint tidak ditemukan.' }, 404, cors);
    } catch (err) {
      console.error('[laporan] ' + (err && err.message ? err.message : String(err)));
      return jawab({ ok: false, error: 'Terjadi kesalahan server. Coba lagi nanti.' }, 500, cors);
    }
  },

  async scheduled(event, env, ctx) {
    const tugas = bersihkanLaporan(env).catch(function (err) {
      console.error('[laporan] pembersihan gagal: ' + (err && err.message ? err.message : String(err)));
    });
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(tugas);
    else await tugas;
  },
};
