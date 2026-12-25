/* Pilihan bahasa. Teks ada di bahasa/id.js dan bahasa/en.js (satu berkas per
 * bahasa, kunci yang sama). Bawaan: Indonesia. Pilihan disimpan di perangkat.
 *
 *   T('kunci', { n: 3 })  teks bahasa terpilih; {n} diisi, angka diformat.
 *                         {n?report|reports} memilih bentuk tunggal/jamak.
 *   T.id('kunci', ...)    selalu Indonesia (teks laporan untuk pengelola).
 *   T.nilai('Banjir')     menerjemahkan nilai baku dari data atau server; teks
 *                         yang tidak dikenal (nama tempat, isi laporan) dibiarkan.
 *
 * Di HTML: data-teks (isi), data-teks-html (isi dengan <b>/<a>), data-teks-label
 * (aria-label), data-teks-placeholder, data-teks-isi (atribut content).
 */
(function () {
  'use strict';
  var KUNCI = 'peta-kendal-bahasa';
  var kamus = window.PETA_BAHASA;
  var bahasa = 'id';
  try {
    if (localStorage.getItem(KUNCI) === 'en') bahasa = 'en';
  } catch (err) {
    // penyimpanan diblokir: pakai Indonesia
  }

  function isi(teks, nilai, lokal) {
    return teks.replace(/\{(\w+)(?:\?([^|}]*)\|([^}]*))?\}/g, function (utuh, k, satu, banyak) {
      var v = nilai ? nilai[k] : undefined;
      if (v === undefined || v === null) return utuh;
      if (satu !== undefined) return v === 1 ? satu : banyak;
      return typeof v === 'number' ? new Intl.NumberFormat(lokal).format(v) : String(v);
    });
  }

  function T(kunci, nilai) {
    var teks = kamus[bahasa][kunci];
    if (teks === undefined) teks = kamus.id[kunci];
    return teks === undefined ? kunci : isi(teks, nilai, T.lokal);
  }
  T.bahasa = bahasa;
  T.lokal = bahasa === 'en' ? 'en-GB' : 'id-ID';
  T.ada = function (kunci) { return kamus.id[kunci] !== undefined; };
  T.id = function (kunci, nilai) { return isi(kamus.id[kunci], nilai, 'id-ID'); };

  var balik = {};
  Object.keys(kamus.id).forEach(function (k) {
    if (!(kamus.id[k] in balik)) balik[kamus.id[k]] = k;
  });
  T.nilai = function (teks) {
    return Object.prototype.hasOwnProperty.call(balik, teks) ? T(balik[teks]) : teks;
  };

  T.pilih = function (baru) {
    try {
      localStorage.setItem(KUNCI, baru);
    } catch (err) {
      return false;
    }
    return true;
  };

  function pasang(atribut, fn) {
    document.querySelectorAll('[' + atribut + ']').forEach(function (el) { fn(el, T(el.getAttribute(atribut))); });
  }

  document.documentElement.lang = bahasa;
  document.title = T('umum.judul');
  pasang('data-teks', function (el, teks) { el.textContent = teks; });
  pasang('data-teks-html', function (el, teks) { el.innerHTML = teks; });
  pasang('data-teks-label', function (el, teks) { el.setAttribute('aria-label', teks); });
  pasang('data-teks-placeholder', function (el, teks) { el.placeholder = teks; });
  pasang('data-teks-isi', function (el, teks) { el.content = teks; });

  window.T = T;
})();
