/* Halaman pengelola laporan warga.
 *
 * Aturan keamanan:
 * - Token hanya ada di sessionStorage dan header Authorization. Tidak di URL,
 *   tidak ditulis ke console, dan baru disimpan setelah server menerimanya.
 * - Semua teks laporan dipasang lewat textContent. Jangan pakai innerHTML.
 */
(function () {
  'use strict';

  var KUNCI = 'peta-admin-token';
  var BATAS_TUNGGU_MS = 15000;
  var NAMA = { baru: 'Baru', terverifikasi: 'Terverifikasi', ditolak: 'Ditolak' };
  var KOSONG = {
    baru: 'Tidak ada laporan baru. Semua sudah diperiksa.',
    terverifikasi: 'Belum ada laporan yang diverifikasi.',
    ditolak: 'Tidak ada laporan yang ditolak.',
  };
  var KABAR = {
    baru: 'dikembalikan ke Baru',
    terverifikasi: 'diverifikasi',
    ditolak: 'ditolak dan hilang dari situs',
  };
  var AKSI = {
    baru: [['terverifikasi', 'Verifikasi'], ['ditolak', 'Tolak']],
    terverifikasi: [['baru', 'Kembalikan ke Baru'], ['ditolak', 'Tolak']],
    ditolak: [['baru', 'Kembalikan ke Baru'], ['terverifikasi', 'Verifikasi']],
  };

  var $ = function (id) { return document.getElementById(id); };
  var status = 'baru';
  var jumlah = null;
  var berikutnya = null;
  var urutan = 0; // jawaban lama diabaikan bila filter sudah diganti atau sudah keluar
  var sedangTolak = null;
  var tombolFilter = Array.prototype.slice.call(document.querySelectorAll('[data-status]'));

  // ---------- Token ----------

  // Cadangan di memori bila browser memblokir sessionStorage.
  var tokenMemori = '';

  function ambilToken() {
    try {
      return sessionStorage.getItem(KUNCI) || tokenMemori;
    } catch (err) {
      return tokenMemori;
    }
  }

  function simpanToken(token) {
    tokenMemori = token;
    try {
      if (token) sessionStorage.setItem(KUNCI, token);
      else sessionStorage.removeItem(KUNCI);
    } catch (err) {
      // tetap memakai tokenMemori
    }
  }

  // ---------- API ----------

  function alamatApi() {
    var url = String((window.PETA_CONFIG || {}).laporanApiUrl || '').trim().replace(/\/+$/, '');
    return /^https:\/\/[A-Za-z0-9.-]+$/.test(url) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url) ? url : '';
  }

  function lamaTunggu(detik) {
    return detik > 90 ? Math.ceil(detik / 60) + ' menit' : 'sekitar 1 menit';
  }

  // Menolak dengan { jenis, pesan }; jenis: token | batas | hilang | jaringan | server.
  function panggil(jalur, opsi) {
    var o = opsi || {};
    var api = alamatApi();
    var gagal = function (jenis, pesan) { return { jenis: jenis, pesan: pesan }; };
    if (!api) return Promise.reject(gagal('server', 'Alamat server laporan belum diatur.'));
    var pemutus = new AbortController();
    var timer = setTimeout(function () { pemutus.abort(); }, BATAS_TUNGGU_MS);
    var headers = { Accept: 'application/json', Authorization: 'Bearer ' + (o.token || ambilToken()) };
    if (o.isi) headers['Content-Type'] = 'application/json';
    return fetch(api + jalur, {
      method: o.metode || 'GET',
      headers: headers,
      body: o.isi ? JSON.stringify(o.isi) : undefined,
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: pemutus.signal,
    })
      .then(
        function (res) {
          return res.json().catch(function () { return {}; }).then(function (data) {
            if (res.ok && data && data.ok) return data;
            if (res.status === 401 || res.status === 403) throw gagal('token', 'Token salah. Periksa lagi, lalu coba masuk.');
            if (res.status === 429) throw gagal('batas', 'Terlalu banyak percobaan. Tunggu ' + lamaTunggu(Number(data.tunggu_detik) || 60) + ', lalu coba lagi.');
            if (res.status === 404) throw gagal('hilang', 'Laporan ini sudah tidak ada di server. Tekan Muat ulang.');
            if (data.kode === 'konfigurasi') throw gagal('server', 'Token admin belum dipasang di server.');
            throw gagal('server', 'Server sedang bermasalah. Coba lagi sebentar lagi.');
          });
        },
        function () {
          throw gagal('jaringan', pemutus.signal.aborted
            ? 'Server terlalu lama menjawab. Periksa internet, lalu coba lagi.'
            : 'Tidak bisa terhubung ke server. Periksa internet, lalu coba lagi.');
        }
      )
      .finally(function () { clearTimeout(timer); });
  }

  // ---------- Tampilan ----------

  function el(tag, kelas, teks) {
    var n = document.createElement(tag);
    if (kelas) n.className = kelas;
    if (teks != null) n.textContent = teks;
    return n;
  }

  // Tulisan warga bisa memakai arah tulis lain; jangan sampai mengacak kartu.
  function teksWarga(tag, kelas, teks) {
    var n = el(tag, kelas, teks);
    n.dir = 'auto';
    return n;
  }

  function sibuk(tombol, ya, teks) {
    if (!tombol.dataset.teks) tombol.dataset.teks = tombol.textContent;
    tombol.disabled = ya;
    tombol.classList.toggle('is-loading', ya);
    tombol.textContent = ya ? teks : tombol.dataset.teks;
  }

  function waktu(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '-';
    return new Intl.DateTimeFormat('id-ID', {
      day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Jakarta',
    }).format(d) + ' WIB';
  }

  function tampilJumlah() {
    tombolFilter.forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.status === status));
      b.querySelector('.admin-jumlah').textContent = jumlah ? String(jumlah[b.dataset.status] || 0) : '–';
    });
    $('judulDaftar').textContent = NAMA[status];
  }

  function tampilKosong() {
    var kosong = !$('daftarLaporan').children.length && !berikutnya;
    $('kosong').textContent = KOSONG[status];
    $('kosong').hidden = !kosong;
  }

  function galatDaftar(pesan) {
    $('galatDaftarTeks').textContent = pesan || '';
    $('galatDaftar').hidden = !pesan;
  }

  function baris(dl, nama, isi) {
    var div = el('div');
    div.appendChild(el('dt', '', nama));
    var dd = el('dd');
    [].concat(isi).forEach(function (x, i) {
      if (i) dd.appendChild(el('br'));
      dd.appendChild(typeof x === 'string' ? document.createTextNode(x) : x);
    });
    div.appendChild(dd);
    dl.appendChild(div);
  }

  function namaKategori(item) {
    var jenis = { kejadian: 'Kejadian', usul: 'Usul fasilitas', koreksi: 'Koreksi data' }[item.jenis] || 'Laporan';
    var kategori = item.jenis === 'kejadian' ? String(item.kategori || '').replace(/-/g, ' ') : item.kategori;
    return jenis + (kategori ? ': ' + kategori : '');
  }

  function lokasi(item) {
    var isi = [];
    if (item.wilayah) isi.push(item.wilayah.charAt(0).toUpperCase() + item.wilayah.slice(1));
    if (item.location_text) isi.push(teksWarga('span', '', 'Patokan: ' + item.location_text));
    if (typeof item.lat === 'number' && typeof item.lon === 'number') {
      var a = el('a', '', 'Lihat di peta');
      a.href = 'https://www.openstreetmap.org/?mlat=' + item.lat.toFixed(6) + '&mlon=' + item.lon.toFixed(6) +
        '#map=18/' + item.lat.toFixed(6) + '/' + item.lon.toFixed(6);
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.setAttribute('aria-label', 'Lihat lokasi ' + item.judul + ' di peta (tab baru)');
      isi.push(a);
    } else isi.push('Tanpa titik di peta');
    return isi;
  }

  function kartu(item) {
    var li = el('li', 'admin-kartu');
    li.dataset.id = item.id;
    var judul = teksWarga('h3', '', item.judul || 'Tanpa judul');
    judul.tabIndex = -1;
    li.appendChild(judul);

    var label = el('div', 'admin-label');
    var gaya = { baru: 'baru', terverifikasi: 'ok', ditolak: 'tolak' }[item.status];
    label.appendChild(el('span', 'laporan-badge laporan-badge-' + gaya, NAMA[item.status]));
    var lewat = !(Date.parse(item.expires_at) > Date.now());
    if (lewat && item.status !== 'ditolak') label.appendChild(el('span', 'laporan-badge laporan-badge-lewat', 'Masa tampil habis'));
    li.appendChild(label);

    li.appendChild(item.deskripsi
      ? teksWarga('p', 'admin-deskripsi', item.deskripsi)
      : el('p', 'admin-kosong', 'Tanpa keterangan.'));

    var dl = el('dl', 'admin-rincian');
    baris(dl, 'Kategori', namaKategori(item));
    if (item.perubahan) baris(dl, 'Yang salah', item.perubahan);
    baris(dl, 'Dikirim', waktu(item.created_at));
    baris(dl, 'Tampil sampai', waktu(item.expires_at));
    baris(dl, 'Lokasi', lokasi(item));
    li.appendChild(dl);

    var galat = el('p', 'pesan-galat');
    galat.setAttribute('role', 'alert');
    galat.hidden = true;
    li.appendChild(galat);

    var aksi = el('div', 'admin-aksi');
    AKSI[item.status].forEach(function (a, i) {
      var b = el('button', a[0] === 'ditolak' ? 'admin-tolak' : i === 0 ? 'primary' : '', a[1]);
      b.type = 'button';
      b.setAttribute('aria-label', a[1] + ': ' + item.judul);
      b.addEventListener('click', function () {
        if (a[0] === 'ditolak') bukaTolak(item, li, b);
        else ubah(item, li, a[0], b);
      });
      aksi.appendChild(b);
    });
    li.appendChild(aksi);
    return li;
  }

  // ---------- Masuk dan keluar ----------

  function tampilMasuk(pesan) {
    urutan++;
    simpanToken('');
    if ($('dialogTolak').open) $('dialogTolak').close();
    // Data laporan tidak ditinggal di halaman setelah keluar.
    $('daftarLaporan').textContent = '';
    $('namaTolak').textContent = '';
    $('kabar').textContent = '';
    jumlah = null;
    berikutnya = null;
    status = 'baru';
    $('kelola').hidden = true;
    $('masuk').hidden = false;
    $('token').value = '';
    lihatToken(false);
    galatMasuk(pesan || '');
    $('token').focus();
  }

  function tampilKelola() {
    $('masuk').hidden = true;
    $('kelola').hidden = false;
    $('token').value = '';
    lihatToken(false);
  }

  function galatMasuk(pesan) {
    $('galatMasuk').textContent = pesan;
    $('galatMasuk').hidden = !pesan;
    if (pesan) $('token').setAttribute('aria-invalid', 'true');
    else $('token').removeAttribute('aria-invalid');
  }

  function lihatToken(ya) {
    $('token').type = ya ? 'text' : 'password';
    $('lihatToken').textContent = ya ? 'Sembunyikan' : 'Tampilkan';
    $('lihatToken').setAttribute('aria-pressed', String(ya));
  }

  $('lihatToken').addEventListener('click', function () { lihatToken($('token').type === 'password'); });
  $('token').addEventListener('input', function () { galatMasuk(''); });

  $('formMasuk').addEventListener('submit', function (ev) {
    ev.preventDefault();
    if ($('tombolMasuk').disabled) return;
    var token = $('token').value.trim();
    galatMasuk('');
    if (!token || !/^[\x21-\x7e]+$/.test(token)) {
      galatMasuk(token ? 'Token tidak boleh memuat spasi atau huruf khusus. Salin ulang tokennya.' : 'Isi token admin dulu.');
      $('token').focus();
      return;
    }
    sibuk($('tombolMasuk'), true, 'Memeriksa…');
    var sesi = ++urutan;
    panggil('/api/admin/laporan?status=baru', { token: token })
      .then(function (data) {
        if (sesi !== urutan) return;
        simpanToken(token);
        tampilKelola();
        pasangData(data, false);
        $('judulDaftar').focus();
      })
      .catch(function (g) {
        if (sesi !== urutan) return;
        galatMasuk(g.pesan || 'Halaman gagal ditampilkan. Coba lagi.');
        $('token').focus();
      })
      .then(function () { sibuk($('tombolMasuk'), false); });
  });

  $('keluar').addEventListener('click', function () { tampilMasuk(); });

  // ---------- Daftar ----------

  function pasangData(data, tambah) {
    var ul = $('daftarLaporan');
    if (!tambah) ul.textContent = '';
    var ada = {};
    Array.prototype.forEach.call(ul.children, function (li) { ada[li.dataset.id] = true; });
    var pertama = null;
    data.items.forEach(function (item) {
      if (ada[item.id] || !AKSI[item.status]) return;
      var li = kartu(item);
      pertama = pertama || li;
      ul.appendChild(li);
    });
    jumlah = data.jumlah;
    berikutnya = data.berikutnya;
    $('lebih').hidden = !berikutnya;
    galatDaftar('');
    tampilJumlah();
    tampilKosong();
    return pertama;
  }

  function tokenDitolak(g) {
    if (g.jenis !== 'token') return false;
    tampilMasuk('Token tidak berlaku lagi. Masuk dengan token yang baru.');
    return true;
  }

  function muat(tambah, tombol) {
    var sesi = ++urutan;
    if (!tambah) {
      $('daftarLaporan').setAttribute('aria-busy', 'true');
      $('kosong').hidden = true;
    }
    galatDaftar('');
    $('kabar').textContent = 'Memuat laporan…';
    if (tombol) sibuk(tombol, true, 'Memuat…');
    return panggil('/api/admin/laporan?status=' + status + (tambah && berikutnya ? '&sesudah=' + encodeURIComponent(berikutnya) : ''))
      .then(function (data) {
        if (sesi !== urutan) return;
        var pertama = pasangData(data, tambah);
        $('kabar').textContent = tombol === $('muatUlang') ? 'Daftar sudah diperbarui.' : '';
        if (tambah && pertama) pertama.querySelector('h3').focus();
      })
      .catch(function (g) {
        if (sesi !== urutan || tokenDitolak(g)) return;
        $('kabar').textContent = '';
        galatDaftar(g.pesan || 'Daftar gagal ditampilkan. Coba lagi.');
      })
      .then(function () {
        if (tombol) sibuk(tombol, false);
        if (sesi === urutan) $('daftarLaporan').removeAttribute('aria-busy');
      });
  }

  tombolFilter.forEach(function (b) {
    b.addEventListener('click', function () {
      if (b.dataset.status === status && $('galatDaftar').hidden) return;
      status = b.dataset.status;
      berikutnya = null;
      $('daftarLaporan').textContent = '';
      $('lebih').hidden = true;
      tampilJumlah();
      muat(false);
    });
  });
  $('muatUlang').addEventListener('click', function () { muat(false, $('muatUlang')); });
  $('cobaLagi').addEventListener('click', function () { muat(false); });
  $('lebih').addEventListener('click', function () { muat(true, $('lebih')); });

  // ---------- Ubah status ----------

  function ubah(item, li, tujuan, tombol) {
    var semua = li.querySelectorAll('button');
    if (tombol.disabled) return;
    var galat = li.querySelector('.pesan-galat');
    galat.hidden = true;
    semua.forEach(function (b) { b.disabled = true; });
    sibuk(tombol, true, 'Menyimpan…');
    panggil('/api/laporan/' + encodeURIComponent(item.id), { metode: 'PATCH', isi: { status: tujuan } })
      .then(function () {
        if ($('kelola').hidden) return;
        // Daftar sudah dimuat ulang atau diganti selagi menyimpan: ambil angka terbaru.
        if (!li.isConnected) {
          muat(false);
          return;
        }
        if (jumlah) {
          jumlah[item.status] = Math.max(0, jumlah[item.status] - 1);
          jumlah[tujuan]++;
        }
        var fokusDiSini = li.contains(document.activeElement) || document.activeElement === document.body;
        var tetangga = li.nextElementSibling || li.previousElementSibling;
        li.remove();
        tampilJumlah();
        tampilKosong();
        $('kabar').textContent = '“' + item.judul + '” ' + KABAR[tujuan] + '.';
        if (fokusDiSini) (tetangga ? tetangga.querySelector('h3') : $('judulDaftar')).focus();
        // Halaman ini habis tetapi server masih punya sisanya.
        if (!$('daftarLaporan').children.length && berikutnya) muat(false);
      })
      .catch(function (g) {
        if ($('kelola').hidden || tokenDitolak(g)) return;
        semua.forEach(function (b) { b.disabled = false; });
        sibuk(tombol, false);
        galat.textContent = 'Status belum berubah. ' + (g.pesan || 'Coba lagi.');
        galat.hidden = false;
        if (document.activeElement === document.body) tombol.focus();
      });
  }

  function bukaTolak(item, li, tombol) {
    sedangTolak = { item: item, li: li, tombol: tombol };
    $('namaTolak').textContent = item.judul;
    $('dialogTolak').showModal();
    $('batalTolak').focus(); // pilihan aman lebih dulu
  }

  $('batalTolak').addEventListener('click', function () { $('dialogTolak').close(); });
  $('yaTolak').addEventListener('click', function () {
    var t = sedangTolak;
    $('dialogTolak').close();
    if (t) ubah(t.item, t.li, 'ditolak', t.tombol);
  });
  $('dialogTolak').addEventListener('close', function () { sedangTolak = null; });

  // ---------- Mulai ----------

  // Halaman dari cache "kembali" browser bisa menampilkan data setelah keluar.
  window.addEventListener('pageshow', function (ev) {
    if (ev.persisted && !ambilToken()) tampilMasuk();
  });

  if (ambilToken()) {
    tampilKelola();
    tampilJumlah();
    muat(false);
  } else tampilMasuk();
})();
