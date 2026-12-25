// Bangun data/risiko.json (Peta risiko dasar & titik pantau Kebondalem–Kendal).
// Jalankan dari akar proyek: node skrip/buat-risiko.mjs
//
// Sifat data: STATIS, bukan kondisi terkini dan bukan delineasi resmi.
// Sumber:
//  - Profil risiko Kab. Kendal: InaRISK BNPB (data IKD 2024 & jiwa terpapar).
//  - Perlintasan jalan–air, simpang lampu merah, fasilitas darurat:
//    OpenStreetMap (data yang sama dengan lapisan peta situs ini).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bacaJson = (rel) => JSON.parse(readFileSync(path.join(ROOT, rel), 'utf8'));

const PUSAT = { lon: 110.2056008, lat: -6.932664 };
const RADIUS_ZONA_M = 150;
const DIPERBARUI = '2026-12-25';

// Profil risiko Kabupaten Kendal dari InaRISK BNPB (diambil 2026-12-25).
// Sumber: https://inarisk.bnpb.go.id/apiv4/data-ikd/3324/2024 dan
// https://inarisk.bnpb.go.id/apiv4/data-jiwa-terpapar/3324
const PROFIL = {
  wilayah: 'Kabupaten Kendal',
  kode_wilayah: '3324',
  tahun: 2024,
  sumber: 'InaRISK BNPB',
  sumber_url: 'https://inarisk.bnpb.go.id/',
  indeks_risiko: 0.7248,
  ambang: { rendah: 0.4, tinggi: 0.8 },
  kategori: 'Sedang',
  metode_kategori: 'Ambang InaRISK: di bawah 0,4 rendah; 0,4–0,8 sedang; 0,8 ke atas tinggi.',
  penduduk: 1032816,
  rumah_risiko_tinggi_banjir: 221056,
  terpapar: [
    { nama: 'Banjir', jiwa: 470491 },
    { nama: 'Banjir Bandang', jiwa: 70652 },
    { nama: 'Tanah Longsor', jiwa: 71037 },
    { nama: 'Kekeringan', jiwa: 1032816 },
    { nama: 'Cuaca Ekstrem', jiwa: 849730 },
    { nama: 'Likuefaksi', jiwa: 499419 },
    { nama: 'Gelombang Ekstrem dan Abrasi', jiwa: 1270 },
    { nama: 'Letusan Gunungapi', jiwa: 162 },
  ],
};

// Node lampu lalu lintas OpenStreetMap di sekitar Kebondalem (17 node).
const SIMPANG_MENTAH = [
  [-6.9318213, 110.186187],
  [-6.9233182, 110.2016359],
  [-6.9365408, 110.2104932],
  [-6.9363823, 110.2103197],
  [-6.9360349, 110.2103806],
  [-6.9356155, 110.2022883],
  [-6.9351802, 110.2023379],
  [-6.921248, 110.2031661],
  [-6.9354487, 110.2024839],
  [-6.9208912, 110.2032727],
  [-6.9209478, 110.2028456],
  [-6.923476, 110.2017097],
  [-6.9235542, 110.2015373],
  [-6.9353397, 110.2018066],
  [-6.9244658, 110.2049767],
  [-6.9246061, 110.2050101],
  [-6.9246823, 110.2048893],
];

// Fasilitas darurat dari OpenStreetMap (way/node center).
const FASILITAS_DARURAT = [
  {
    id: 'darurat-rsud',
    nama: 'RSUD dr. H. Soewondo Kendal',
    jenis: 'Rumah sakit rujukan',
    alamat: 'Jl. Laut, Kendal',
    lat: -6.918071,
    lon: 110.206677,
    telepon: '',
    keterangan: 'Rumah sakit umum daerah Kabupaten Kendal (OpenStreetMap).',
  },
  {
    id: 'darurat-polres',
    nama: 'Polres Kendal',
    jenis: 'Kepolisian',
    alamat: '',
    lat: -6.925296,
    lon: 110.207406,
    telepon: '',
    keterangan: 'Kantor Kepolisian Resor Kendal (OpenStreetMap). Untuk darurat hubungi 110.',
  },
  {
    id: 'darurat-pmi',
    nama: 'PMI Kabupaten Kendal',
    jenis: 'PMI',
    alamat: 'Jln. Soekarno-Hatta',
    lat: -6.921953,
    lon: 110.181838,
    telepon: '+62 294 381139',
    keterangan: 'Markas PMI Kabupaten Kendal (OpenStreetMap).',
  },
  {
    id: 'darurat-pmi-udd',
    nama: 'UDD PMI Kabupaten Kendal',
    jenis: 'Unit donor darah',
    alamat: 'Jl. Soekarno-Hatta',
    lat: -6.9219,
    lon: 110.181619,
    telepon: '+62 294 384807',
    keterangan: 'Unit Donor Darah PMI Kabupaten Kendal (OpenStreetMap).',
  },
  {
    id: 'darurat-pmi-posko',
    nama: 'Posko PMI Kabupaten Kendal',
    jenis: 'Posko PMI',
    alamat: 'Jln. Soekarno-Hatta barat',
    lat: -6.921872,
    lon: 110.181442,
    telepon: '+62 838 9396 6065',
    keterangan: 'Posko PMI Kabupaten Kendal (OpenStreetMap).',
  },
];

const JENIS_AIR = {
  drain: 'saluran drainase',
  stream: 'aliran air',
  river: 'sungai',
  canal: 'kanal',
};

function jarakM(a, b) {
  const R = 6371000;
  const rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function segIntersect(a, b, c, d) {
  const r = [b[0] - a[0], b[1] - a[1]];
  const s = [d[0] - c[0], d[1] - c[1]];
  const den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-15) return null;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
  const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
  return { lon: a[0] + t * r[0], lat: a[1] + t * r[1] };
}

function bacaGaris(geojson) {
  return geojson.features
    .filter((f) => f.geometry && f.geometry.type === 'LineString')
    .map((f) => ({
      nama: (f.properties && f.properties.nama) || '',
      jenis: (f.properties && f.properties.jenis) || '',
      coords: f.geometry.coordinates,
    }));
}

function poligonLingkaran(lon, lat, radiusM, langkah = 28) {
  const coords = [];
  const perDegLat = 111320;
  const perDegLon = 111320 * Math.cos((lat * Math.PI) / 180);
  for (let i = 0; i <= langkah; i++) {
    const sudut = (i / langkah) * Math.PI * 2;
    const dLat = (radiusM * Math.cos(sudut)) / perDegLat;
    const dLon = (radiusM * Math.sin(sudut)) / perDegLon;
    coords.push([Number((lon + dLon).toFixed(6)), Number((lat + dLat).toFixed(6))]);
  }
  return coords;
}

function build() {
  const sungai = bacaGaris(bacaJson('data/sungai.geojson'));
  const jalan = bacaGaris(bacaJson('data/jalan-utama.geojson'));

  // 1) Perlintasan jalan utama × saluran air/sungai (hanya jalan bernama).
  const temuan = [];
  for (const j of jalan) {
    if (!j.nama) continue;
    for (const s of sungai) {
      for (let i = 0; i < j.coords.length - 1; i++) {
        const a = j.coords[i];
        const b = j.coords[i + 1];
        const minLon = Math.min(a[0], b[0]) - 1e-6;
        const maxLon = Math.max(a[0], b[0]) + 1e-6;
        const minLat = Math.min(a[1], b[1]) - 1e-6;
        const maxLat = Math.max(a[1], b[1]) + 1e-6;
        for (let k = 0; k < s.coords.length - 1; k++) {
          const c = s.coords[k];
          const d = s.coords[k + 1];
          if (Math.max(c[0], d[0]) < minLon || Math.min(c[0], d[0]) > maxLon) continue;
          if (Math.max(c[1], d[1]) < minLat || Math.min(c[1], d[1]) > maxLat) continue;
          const p = segIntersect(a, b, c, d);
          if (p) {
            temuan.push({ lon: p.lon, lat: p.lat, jalan: j.nama, jenisAir: s.jenis, namaAir: s.nama });
          }
        }
      }
    }
  }
  // Kelompokkan perlintasan berdekatan pada jalan yang sama (≤300 m).
  const kelompokBanjir = [];
  for (const t of temuan) {
    const k = kelompokBanjir.find(
      (c) => c.jalan === t.jalan && jarakM(c, t) <= 300
    );
    if (k) {
      const n = k.n + 1;
      k.lon = (k.lon * k.n + t.lon) / n;
      k.lat = (k.lat * k.n + t.lat) / n;
      k.n = n;
    } else {
      kelompokBanjir.push({ ...t, n: 1 });
    }
  }
  kelompokBanjir.sort((a, b) => jarakM(PUSAT, a) - jarakM(PUSAT, b));

  const zona = [];
  const titik = [];
  kelompokBanjir.forEach((c, i) => {
    const air = JENIS_AIR[c.jenisAir] || 'saluran air';
    const nama = `Pantau genangan — ${c.jalan} × ${c.namaAir || air}`;
    const id = 'banjir-' + String(i + 1).padStart(2, '0');
    const jarak = Math.round(jarakM(PUSAT, c));
    const props = {
      id,
      kategori: 'banjir',
      nama,
      keterangan:
        `Perlintasan ${c.jalan} dengan ${c.namaAir || air} (${jarak} m dari pusat Kebondalem). ` +
        'Titik pantau genangan; bukan lokasi banjir aktual.',
      radius_m: RADIUS_ZONA_M,
      sumber: 'OpenStreetMap (jalan utama × perairan)',
      catatan: 'Zona indikatif radius 150 m, bukan delineasi rendaman banjir resmi.',
      lon: Number(c.lon.toFixed(6)),
      lat: Number(c.lat.toFixed(6)),
    };
    zona.push({
      type: 'Feature',
      properties: props,
      geometry: {
        type: 'Polygon',
        coordinates: [poligonLingkaran(c.lon, c.lat, RADIUS_ZONA_M)],
      },
    });
    titik.push({ ...props, tipe: 'titik' });
  });

  // 2) Simpang lampu merah: kelompokkan node berdekatan (≤90 m).
  const kelompokSimpang = [];
  for (const [lat, lon] of SIMPANG_MENTAH) {
    const cocok = kelompokSimpang.find((c) => jarakM(c, { lat, lon }) <= 90);
    if (cocok) {
      const n = cocok.n + 1;
      cocok.lat = (cocok.lat * cocok.n + lat) / n;
      cocok.lon = (cocok.lon * cocok.n + lon) / n;
      cocok.n = n;
    } else {
      kelompokSimpang.push({ lat, lon, n: 1 });
    }
  }
  // Gabungkan kelompok yang menjadi berdekatan setelah pembaruan rata-rata.
  let bergabung = true;
  while (bergabung) {
    bergabung = false;
    for (let i = 0; i < kelompokSimpang.length && !bergabung; i++) {
      for (let j = i + 1; j < kelompokSimpang.length; j++) {
        const a = kelompokSimpang[i];
        const b = kelompokSimpang[j];
        if (jarakM(a, b) <= 90) {
          const n = a.n + b.n;
          a.lat = (a.lat * a.n + b.lat * b.n) / n;
          a.lon = (a.lon * a.n + b.lon * b.n) / n;
          a.n = n;
          kelompokSimpang.splice(j, 1);
          bergabung = true;
          break;
        }
      }
    }
  }
  // Nama jalan terdekat dari jalan bernama (untuk label).
  const titikJalan = [];
  for (const j of jalan) {
    if (!j.nama) continue;
    for (const p of j.coords) titikJalan.push({ lat: p[1], lon: p[0], nama: j.nama });
  }
  kelompokSimpang.sort((a, b) => jarakM(PUSAT, a) - jarakM(PUSAT, b));
  kelompokSimpang.forEach((c, i) => {
    let terdekat = null;
    let dMin = Infinity;
    for (const p of titikJalan) {
      const d = jarakM(c, p);
      if (d < dMin) {
        dMin = d;
        terdekat = p;
      }
    }
    const namaJalan = terdekat && dMin <= 120 ? terdekat.nama : '';
    const label = namaJalan ? `Simpang lampu merah — ${namaJalan}` : 'Simpang lampu merah';
    const lat = Number(c.lat.toFixed(6));
    const lon = Number(c.lon.toFixed(6));
    titik.push({
      id: 'simpang-' + String(i + 1).padStart(2, '0'),
      kategori: 'simpang',
      nama: label,
      keterangan:
        `Titik lampu lalu lintas OpenStreetMap (${c.n} node berdekatan). ` +
        'Dipakai sebagai titik pantau kemacetan/kecelakaan; belum ada data kejadian.',
      sumber: 'OpenStreetMap (highway=traffic_signals)',
      catatan: 'Bukan data kecelakaan atau kemacetan terkini.',
      lat,
      lon,
    });
  });

  // 3) Fasilitas darurat.
  for (const f of FASILITAS_DARURAT) {
    titik.push({
      id: f.id,
      kategori: 'darurat',
      nama: f.nama,
      jenis: f.jenis,
      alamat: f.alamat,
      telepon: f.telepon,
      keterangan: f.keterangan,
      sumber: 'OpenStreetMap',
      catatan: 'Daftar belum lengkap; hubungi 112/110/113/119 untuk darurat.',
      lat: f.lat,
      lon: f.lon,
    });
  }

  const data = {
    meta: {
      judul: 'Peta risiko dasar & titik pantau Kebondalem–Kendal',
      versi: 1,
      diperbarui: DIPERBARUI,
      sifat: 'risiko_dasar_statis',
      cakupan: 'Kelurahan Kebondalem dan sekitar (radius ±3 km dari pusat)',
      peringatan:
        'Data risiko dasar statis — bukan kondisi terkini, bukan delineasi resmi, dan bukan pengganti layanan darurat. Untuk darurat hubungi 112/110/113/119.',
      sumber: [
        { nama: 'InaRISK BNPB — profil risiko Kab. Kendal 2024', url: 'https://inarisk.bnpb.go.id/' },
        { nama: 'OpenStreetMap contributors (ODbL 1.0)', url: 'https://www.openstreetmap.org/copyright' },
      ],
      metode_zona_banjir:
        'Radius 150 m di sekitar perlintasan jalan utama dan saluran air/sungai OpenStreetMap; indikatif untuk titik pantau genangan, bukan peta rendaman resmi.',
      catatan_insiden:
        'Belum ada laporan insiden terkini; lapisan laporan warga direncanakan pada fase berikutnya.',
      keterbatasan:
        'Titik rawan kebakaran dan riwayat kejadian kecelakaan/banjir belum tersedia dari sumber yang dapat diverifikasi, sehingga tidak dicantumkan.',
    },
    profil: PROFIL,
    zona,
    titik,
  };

  writeFileSync(path.join(ROOT, 'data/risiko.json'), JSON.stringify(data, null, 2) + '\n');
  console.log(
    `data/risiko.json ditulis: ${zona.length} zona pantau, ${titik.length} titik ` +
      `(${titik.filter((t) => t.kategori === 'simpang').length} simpang, ` +
      `${titik.filter((t) => t.kategori === 'darurat').length} fasilitas darurat).`
  );
}

build();
