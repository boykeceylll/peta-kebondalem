/* Peta cadangan 2D untuk perangkat tanpa WebGL.
 * Meniru bagian API MapLibre yang dipakai app.js (Map, Marker, Popup,
 * LngLatBounds) di atas Leaflet lokal (vendor/leaflet/), jadi app.js memakai
 * kode yang sama untuk kedua mesin peta.
 *
 * Leaflet baru diunduh saat dibutuhkan. Sebelum siap (atau bila gagal), semua
 * metode tetap aman dipanggil: penanda dan lapisan dicatat dulu, lalu dipasang
 * setelah Leaflet tersedia.
 *
 * Skala zoom MapLibre (ubin 512 px) = zoom Leaflet (ubin 256 px) - 1.
 */
(function () {
  'use strict';

  var TILE_JALAN = {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    maxZoom: 19,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>',
  };
  var SELISIH_ZOOM = 1;
  var BATAS_TUNGGU_MS = 12000;

  function pasangEvent(obj) {
    var daftar = {};
    obj.on = function (nama, fn) {
      (daftar[nama] = daftar[nama] || []).push(fn);
      return obj;
    };
    obj.off = function (nama, fn) {
      daftar[nama] = (daftar[nama] || []).filter(function (f) { return f !== fn && f._asli !== fn; });
      return obj;
    };
    obj.once = function (nama, fn) {
      var sekali = function (data) {
        obj.off(nama, sekali);
        fn(data);
      };
      sekali._asli = fn;
      return obj.on(nama, sekali);
    };
    obj._kirim = function (nama, data) {
      (daftar[nama] || []).slice().forEach(function (fn) { fn(data); });
    };
  }

  function muatLeaflet() {
    if (window.L && window.L.map) return Promise.resolve(window.L);
    return new Promise(function (resolve, reject) {
      var css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = 'vendor/leaflet/leaflet.css';
      // Sebelum style.css agar gaya situs tetap menang.
      document.head.insertBefore(css, document.querySelector('link[href="style.css"]'));
      var skrip = document.createElement('script');
      var timer = setTimeout(function () { reject(new Error('Leaflet terlalu lama dimuat')); }, BATAS_TUNGGU_MS);
      skrip.src = 'vendor/leaflet/leaflet.js';
      skrip.onload = function () {
        clearTimeout(timer);
        if (window.L && window.L.map) resolve(window.L);
        else reject(new Error('Leaflet tidak tersedia'));
      };
      skrip.onerror = function () {
        clearTimeout(timer);
        reject(new Error('Leaflet gagal dimuat'));
      };
      document.head.appendChild(skrip);
    });
  }

  // Nilai paint MapLibre: angka/teks, ['get', properti], atau interpolate linear zoom.
  function nilaiPaint(nilai, zoom, props) {
    if (!Array.isArray(nilai)) return nilai;
    if (nilai[0] === 'get') return props ? props[nilai[1]] : undefined;
    if (nilai[0] === 'interpolate') {
      var titik = nilai.slice(3);
      if (zoom <= titik[0]) return titik[1];
      for (var i = 2; i < titik.length; i += 2) {
        if (zoom <= titik[i]) {
          var t = (zoom - titik[i - 2]) / (titik[i] - titik[i - 2]);
          return titik[i - 1] + t * (titik[i + 1] - titik[i - 1]);
        }
      }
      return titik[titik.length - 1];
    }
    return undefined;
  }

  function gayaLapisan(spec, zoom, props) {
    var p = spec.paint || {};
    if (spec.type === 'fill') {
      return {
        stroke: false,
        fill: true,
        fillColor: nilaiPaint(p['fill-color'], zoom, props) || '#666666',
        fillOpacity: nilaiPaint(p['fill-opacity'], zoom, props),
      };
    }
    var lebar = nilaiPaint(p['line-width'], zoom, props) || 1;
    var putus = p['line-dasharray'];
    return {
      fill: false,
      color: nilaiPaint(p['line-color'], zoom, props) || '#666666',
      weight: lebar,
      opacity: nilaiPaint(p['line-opacity'], zoom, props),
      dashArray: putus ? putus.map(function (n) { return n * lebar; }).join(' ') : null,
    };
  }

  function Peta(opsi) {
    var peta = this;
    var L = null;
    var lmap = null;
    var ubin = null;
    var wadah = typeof opsi.container === 'string' ? document.getElementById(opsi.container) : opsi.container;
    var pusat = opsi.center;
    var zoom = opsi.zoom;
    var gaya = opsi.style;
    var sumber = {};
    var lapisan = {};
    var tertunda = [];
    pasangEvent(peta);

    function gambarLapisan(id) {
      var lap = lapisan[id];
      if (!lmap || !lap) return;
      if (lap.objek) lap.objek.remove();
      lap.objek = null;
      var src = sumber[lap.spec.source];
      if (!lap.tampil || !src || !src.data || (lap.spec.type !== 'line' && lap.spec.type !== 'fill')) return;
      lap.objek = L.geoJSON(src.data, {
        attribution: src.atribusi,
        smoothFactor: src.tolerance === 0 ? 0 : 1,
        interactive: false,
        style: function (f) { return gayaLapisan(lap.spec, peta.getZoom(), f && f.properties); },
      }).addTo(lmap);
    }

    function pasangUbin() {
      if (!lmap) return;
      if (ubin) ubin.remove();
      var raster = null;
      if (gaya && typeof gaya === 'object') {
        Object.keys(gaya.sources).forEach(function (k) {
          if (gaya.sources[k].type === 'raster') raster = gaya.sources[k];
        });
      }
      ubin = L.tileLayer(raster ? raster.tiles[0] : TILE_JALAN.url, {
        maxNativeZoom: raster ? raster.maxzoom : TILE_JALAN.maxZoom,
        maxZoom: 20,
        attribution: raster ? raster.attribution : TILE_JALAN.attribution,
      });
      var pernahMuat = false;
      var sudahLapor = false;
      ubin.on('tileload', function () {
        if (!pernahMuat) peta._kirim('ubin-siap');
        pernahMuat = true;
      });
      ubin.on('tileerror', function () {
        if (pernahMuat || sudahLapor) return;
        sudahLapor = true;
        peta._kirim('error', { error: new Error('ubin peta 2D gagal dimuat') });
        peta._kirim('ubin-gagal');
      });
      ubin.addTo(lmap);
    }

    function arahkan(target, z, animasi) {
      pusat = target;
      if (typeof z === 'number') zoom = z;
      if (lmap) lmap.setView([pusat[1], pusat[0]], Math.round(zoom + SELISIH_ZOOM), { animate: animasi });
    }

    function animasiBoleh() {
      return !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    peta._pasang = function (fn) {
      if (lmap) fn(L, lmap);
      else tertunda.push(fn);
    };
    peta._batalPasang = function (fn) {
      tertunda = tertunda.filter(function (f) { return f !== fn; });
    };

    peta.addControl = function () { return peta; };
    peta.getContainer = function () { return wadah; };
    peta.getZoom = function () { return lmap ? lmap.getZoom() - SELISIH_ZOOM : zoom; };
    peta.getCenter = function () {
      return lmap ? lmap.getCenter() : { lat: pusat[1], lng: pusat[0] };
    };
    peta.project = function (lngLat) {
      return lmap ? lmap.latLngToContainerPoint([lngLat[1], lngLat[0]]) : null;
    };
    peta.unproject = function (titik) {
      return lmap ? lmap.containerPointToLatLng(titik) : null;
    };
    peta.resize = function () {
      if (lmap) lmap.invalidateSize({ animate: false });
      return peta;
    };
    peta.jumpTo = function (o) {
      var c = peta.getCenter();
      arahkan(o.center || [c.lng, c.lat], typeof o.zoom === 'number' ? o.zoom : peta.getZoom(), false);
      return peta;
    };
    peta.flyTo = peta.easeTo = function (o) {
      var c = peta.getCenter();
      arahkan(o.center || [c.lng, c.lat], typeof o.zoom === 'number' ? o.zoom : peta.getZoom(), o.duration !== 0 && animasiBoleh());
      return peta;
    };
    peta.fitBounds = function (batas, o) {
      var b = batas._batas;
      if (!lmap) {
        pusat = [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2];
        return peta;
      }
      lmap.fitBounds([[b[0][1], b[0][0]], [b[1][1], b[1][0]]], {
        padding: [o.padding || 0, o.padding || 0],
        maxZoom: (o.maxZoom || 18) + SELISIH_ZOOM,
        animate: animasiBoleh(),
      });
      return peta;
    };

    peta.addSource = function (id, spec) {
      sumber[id] = {
        data: spec.data,
        atribusi: spec.attribution,
        tolerance: spec.tolerance,
        setData: function (data) {
          sumber[id].data = data;
          Object.keys(lapisan).forEach(function (k) {
            if (lapisan[k].spec.source === id) gambarLapisan(k);
          });
        },
      };
    };
    peta.getSource = function (id) { return sumber[id]; };
    peta.removeSource = function (id) { delete sumber[id]; };
    peta.addLayer = function (spec) {
      lapisan[spec.id] = { spec: spec, tampil: true, objek: null };
      gambarLapisan(spec.id);
    };
    peta.getLayer = function (id) { return lapisan[id]; };
    peta.removeLayer = function (id) {
      if (lapisan[id] && lapisan[id].objek) lapisan[id].objek.remove();
      delete lapisan[id];
    };
    peta.moveLayer = function (id) {
      if (lapisan[id] && lapisan[id].objek) lapisan[id].objek.bringToFront();
    };
    peta.setLayoutProperty = function (id, nama, nilai) {
      var lap = lapisan[id];
      if (!lap || nama !== 'visibility' || lap.tampil === (nilai === 'visible')) return;
      lap.tampil = nilai === 'visible';
      gambarLapisan(id);
    };
    peta.setTerrain = function () {};
    peta.setStyle = function (baru) {
      gaya = baru;
      Object.keys(lapisan).forEach(peta.removeLayer);
      sumber = {};
      pasangUbin();
      setTimeout(function () { peta._kirim('style.load'); }, 0);
      return peta;
    };

    muatLeaflet()
      .then(function (pustaka) {
        L = pustaka;
        wadah.textContent = '';
        lmap = L.map(wadah, { zoomControl: false, attributionControl: true, zoomAnimation: animasiBoleh() });
        lmap.attributionControl.setPrefix(false);
        // Kiri bawah: keterangan penanda membuka ke atas, jadi tombol tutupnya tidak tertutup.
        L.control.zoom({ position: 'bottomleft', zoomInTitle: window.T('peta.perbesar'), zoomOutTitle: window.T('peta.perkecil') }).addTo(lmap);
        lmap.setView([pusat[1], pusat[0]], Math.round(zoom + SELISIH_ZOOM), { animate: false });
        ['move', 'moveend'].forEach(function (nama) {
          lmap.on(nama, function () { peta._kirim(nama); });
        });
        lmap.on('click', function (ev) {
          peta._kirim('click', { lngLat: { lng: ev.latlng.lng, lat: ev.latlng.lat } });
        });
        lmap.on('zoomend', function () {
          Object.keys(lapisan).forEach(function (id) {
            var lap = lapisan[id];
            if (lap.objek) lap.objek.setStyle(function (f) { return gayaLapisan(lap.spec, peta.getZoom(), f && f.properties); });
          });
          peta._kirim('zoomend');
        });
        if (typeof ResizeObserver !== 'undefined') {
          new ResizeObserver(function () { lmap.invalidateSize({ animate: false }); }).observe(wadah);
        }
        pasangUbin();
        Object.keys(lapisan).forEach(gambarLapisan);
        var antre = tertunda;
        tertunda = [];
        antre.forEach(function (fn) { fn(L, lmap); });
        peta._kirim('style.load');
        peta._kirim('siap');
      })
      .catch(function (err) {
        peta._kirim('error', { error: err });
        if (!lmap) peta._kirim('gagal');
      });
  }

  function Popup(opsi) {
    var popup = this;
    var o = opsi || {};
    var isi = '';
    var objek = null;
    pasangEvent(popup);

    popup.setHTML = popup.setDOMContent = function (konten) {
      isi = konten;
      if (objek) objek.setContent(konten);
      return popup;
    };
    popup.isOpen = function () { return !!objek; };
    popup.remove = function () {
      if (objek) objek.remove();
      return popup;
    };
    popup._buka = function (L, lmap, lngLat) {
      if (objek) return;
      var lebar = parseInt(o.maxWidth, 10) || 280;
      var baru = L.popup({
        offset: [0, -(o.offset || 0) + 7],
        maxWidth: Math.min(lebar, lmap.getSize().x - 40),
        minWidth: Math.min(200, lmap.getSize().x - 60),
        className: o.className || '',
      }).setLatLng([lngLat[1], lngLat[0]]).setContent(isi);
      baru.on('remove', function () {
        objek = null;
        popup._kirim('close');
      });
      objek = baru;
      baru.openOn(lmap);
      var tutup = baru.getElement() && baru.getElement().querySelector('.leaflet-popup-close-button');
      if (tutup) tutup.setAttribute('aria-label', window.T('peta.tutupKeterangan'));
      popup._kirim('open');
      if (objek) objek.update();
    };
  }

  function Marker(opsi) {
    var marker = this;
    var el = opsi.element;
    var posisi = [0, 0];
    var popup = null;
    var peta = null;
    var objek = null;
    pasangEvent(marker);

    function pasang(L, lmap) {
      objek = L.marker([posisi[1], posisi[0]], {
        icon: L.divIcon({ className: 'peta2d-ikon', html: el, iconSize: null }),
        keyboard: false,
      });
      objek.on('click', function () { marker.togglePopup(); });
      objek.addTo(lmap);
    }

    el.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      ev.preventDefault();
      marker.togglePopup();
    });

    marker.setLngLat = function (lngLat) {
      posisi = lngLat;
      if (objek) objek.setLatLng([posisi[1], posisi[0]]);
      return marker;
    };
    marker.getLngLat = function () { return { lng: posisi[0], lat: posisi[1] }; };
    marker.setPopup = function (p) {
      popup = p;
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
      return marker;
    };
    marker.getPopup = function () { return popup; };
    marker.togglePopup = function () {
      if (!popup || !peta) return marker;
      if (popup.isOpen()) popup.remove();
      else peta._pasang(function (L, lmap) { popup._buka(L, lmap, posisi); });
      return marker;
    };
    marker.addTo = function (tujuan) {
      peta = tujuan;
      peta._pasang(pasang);
      return marker;
    };
    marker.remove = function () {
      if (popup) popup.remove();
      if (peta) peta._batalPasang(pasang);
      if (objek) objek.remove();
      objek = null;
      peta = null;
      return marker;
    };
  }

  function LngLatBounds(sw, ne) {
    var b = [sw.slice(), ne.slice()];
    this._batas = b;
    this.extend = function (c) {
      b[0] = [Math.min(b[0][0], c[0]), Math.min(b[0][1], c[1])];
      b[1] = [Math.max(b[1][0], c[0]), Math.max(b[1][1], c[1])];
      return this;
    };
  }

  window.PETA2D = { Map: Peta, Marker: Marker, Popup: Popup, LngLatBounds: LngLatBounds };
})();
