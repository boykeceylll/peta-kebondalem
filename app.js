(function () {
  'use strict';

  var CFG = window.PETA_CONFIG || {};
  // MapLibre memakai urutan [bujur, lintang] = [lon, lat].
  // Pusat Kecamatan Kendal: titik tengah 20 kelurahan (skrip/ambil-batas.mjs).
  var CENTER_LNGLAT = [110.20796, -6.91703];
  var DEFAULT_CENTER = [-6.91703, 110.20796]; // [lat, lon] untuk hitung jarak
  var SUMBER_BATAS = T('batas.sumber');
  var OSRM = String(CFG.osrmUrl || 'https://router.project-osrm.org').replace(/\/+$/, '');
  var FIELD_KEY = 'peta-kebondalem-mode-lapangan';

  var STYLES = {
    jalan: 'https://tiles.openfreemap.org/styles/liberty',
    terang: 'https://tiles.openfreemap.org/styles/positron',
    gelap: 'https://tiles.openfreemap.org/styles/dark',
    satelit: {
      version: 8,
      sources: {
        satelit: {
          type: 'raster',
          tiles: [
            'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          ],
          tileSize: 256,
          maxzoom: 19,
          attribution:
            'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community | &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>',
        },
      },
      layers: [{ id: 'satelit', type: 'raster', source: 'satelit' }],
    },
  };

  var TERRAIN_TILES = [
    'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
  ];
  var TERRAIN_EXAGGERATION = 1.5;

  // Dua mesin peta dengan API yang sama: MapLibre (3D, butuh WebGL) dan
  // PETA2D (Leaflet, peta2d.js) sebagai cadangan. Kegagalan peta tidak boleh
  // menghentikan daftar, menu, maupun form laporan.
  var GL = window.maplibregl;
  var modePeta = '3d'; // '3d' | '2d' | 'tanpa'
  var map;

  function catatMasalah(bagian, err) {
    if (window.console && console.warn) console.warn('[' + bagian + ']', (err && err.message) || err);
  }

  function tampilkanPesanPeta(teks, cobaLagi) {
    var kotak = document.getElementById('mapNotice');
    var tombol = document.getElementById('mapRetry');
    document.getElementById('mapNoticeText').textContent = teks || '';
    kotak.hidden = !teks;
    tombol.onclick = cobaLagi || null;
    tombol.hidden = !cobaLagi;
  }

  function muatUlangHalaman() {
    window.location.reload();
  }

  try {
    map = new GL.Map({
      container: 'map',
      style: STYLES.jalan,
      center: CENTER_LNGLAT,
      zoom: 13,
      pitch: 0,
      bearing: 0,
      maxPitch: 70,
      attributionControl: { compact: false },
      locale: {
        'NavigationControl.ZoomIn': T('peta.perbesar'),
        'NavigationControl.ZoomOut': T('peta.perkecil'),
        'NavigationControl.ResetBearing': T('peta.utara'),
        'AttributionControl.ToggleAttribution': T('peta.atribusi'),
        'Popup.Close': T('peta.tutupKeterangan'),
        'Map.Title': T('peta.nama'),
        'Marker.Title': T('peta.penanda'),
      },
    });
    map.addControl(new GL.NavigationControl({ visualizePitch: true }), 'top-right');
  } catch (err) {
    catatMasalah('peta', err);
    var wadahPeta = document.getElementById('map');
    wadahPeta.textContent = '';
    wadahPeta.className = '';
    modePeta = '2d';
    document.body.classList.add('peta-2d');
    GL = window.PETA2D;
    map = new GL.Map({ container: 'map', style: STYLES.jalan, center: CENTER_LNGLAT, zoom: 13 });
    tampilkanPesanPeta(T('peta.pakai2d'), muatUlangHalaman);
    map.on('gagal', function () {
      modePeta = 'tanpa';
      document.body.classList.add('tanpa-peta');
      tampilkanPesanPeta(T('peta.gagal'), muatUlangHalaman);
    });
  }

  var state = {
    data: null,
    byId: new Map(),
    active: new Set(),
    q: '',
    sort: 'jarak',
    kelurahan: '',
    userPos: null,
    markers: new Map(),
    is3D: false,
    basemap: 'jalan',
    overlays: { sungai: true, jalan: true, batas: false, kamera: true, risiko: true, zona: false, darurat: true, laporan: true, admin: false },
    geo: { sungai: null, jalan: null, batas: null },
    route: null,
    terrain: false,
    risiko: null,
    riskEntries: [],
    riskById: new Map(),
    laporan: [],
    laporanEntries: [],
    laporanById: new Map(),
    laporanLastFetch: 0,
    laporanGagal: false,
    laporanFetching: false,
    laporanTimer: null,
    turnstileWidget: null,
    turnstileToken: '',
    turnstileKotak: '',
    admin: null,
    adminEntries: [],
    adminById: new Map(),
    cameras: null,
    cameraMarkers: new Map(),
    cameraMarkerByPos: new Map(),
    cameraMarkerEls: [],
    verifikasi: {},
    jumlahTambahan: 0,
  };
  var userMarker = null;
  var styleReady = false;
  var cameraArea = 'semua';
  var cameraPlayers = new Map();
  var hlsPromise = null;
  var activeCameraPopupGroup = null;
  var cameraOverlay = null;
  var cameraPreviewCards = [];
  var cameraPreviewRefreshTimer = null;
  var CAMERA_PREVIEW_ZOOM_MIN = 15;

  var $ = function (id) {
    return document.getElementById(id);
  };

  // ---------- Arsitektur interaksi terpusat ----------
  // Registry mendeskripsikan pola tiap aksi; runAction menangani lock,
  // aria-busy, live status, timeout, durasi minimum, dan cleanup.
  var ACTIONS = {
    route: { pattern: 'progress', label: T('rute.menghitung'), timeout: 20000, min: 350 },
    locate: { pattern: 'pulse', label: T('lokasi.mencari'), timeout: 30000, min: 300 },
    map: { pattern: 'map', label: T('peta.memperbarui'), timeout: 15000, min: 250 },
    terrain: { pattern: 'map', label: T('peta.relief'), timeout: 15000, min: 250 },
    filter: { pattern: 'skeleton', label: T('daftar.memperbarui'), timeout: 3000, min: 120 },
    dialog: { pattern: 'spinner', label: T('umum.menyiapkan'), timeout: 3000, min: 180 },
    copy: { pattern: 'success', label: T('salin.menyalin'), timeout: 4000, min: 180 }
  };
  var activeActions = {};
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function actionStatus(message) {
    var live = $('actionLive');
    if (live) live.textContent = message || '';
  }

  function setButtonBusy(button, busy, label) {
    if (button && window.PKMotion) {
      PKMotion.morph(button, function () { applyBusy(button, busy, label); });
    } else applyBusy(button, busy, label);
  }

  function applyBusy(button, busy, label) {
    if (!button) return;
    if (busy) {
      if (!button.dataset.idleLabel) button.dataset.idleLabel = button.textContent;
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      button.classList.add('is-loading');
      button.textContent = label || button.dataset.idleLabel;
    } else {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      button.classList.remove('is-loading');
      if (button.dataset.idleLabel) button.textContent = button.dataset.idleLabel;
      delete button.dataset.idleLabel;
    }
  }

  function runAction(name, options, task) {
    var spec = ACTIONS[name] || ACTIONS.dialog;
    var key = options && options.key ? options.key : name;
    if (activeActions[key]) {
      // Filter/pencarian harus selalu memakai masukan terbaru.
      if (spec.pattern === 'skeleton') task(null);
      return activeActions[key].promise;
    }
    var button = options && options.button;
    var mapBusy = spec.pattern === 'map';
    var started = Date.now();
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var overlay = $('mapLoading');
    var list = $('list');
    var timer;
    var stageTimer;
    var lockedControls = [];
    if (button) setButtonBusy(button, true, spec.label);
    if (mapBusy) {
      ['basemap', 'layerSungai', 'layerJalan', 'layerBatas', 'layerZona', 'layerTerrain', 'layerKamera', 'layerRisiko', 'layerDarurat', 'layerLaporan', 'layerAdmin'].forEach(function (id) {
        var control = $(id);
        if (control) {
          lockedControls.push({ element: control, disabled: control.disabled });
          control.disabled = true;
        }
      });
    }
    if (name === 'locate' || name === 'route') {
      var stages = name === 'locate'
        ? [T('lokasi.mencariAnda'), T('lokasi.masih')]
        : [T('rute.mencari'), T('rute.masih')];
      var stageIndex = 0;
      stageTimer = setInterval(function () {
        stageIndex = Math.min(stageIndex + 1, stages.length - 1);
        if (options && options.status) actionStatus(stages[stageIndex]);
        if (name === 'route' && $('routeBox').classList.contains('route-loading')) {
          var label = $('routeBox').querySelector('span');
          if (label) label.textContent = stages[stageIndex];
        }
      }, 3500);
    }
    if (mapBusy && overlay) {
      overlay.hidden = false;
      overlay.className = 'map-loading map-loading-' + spec.pattern;
      overlay.setAttribute('aria-hidden', 'false');
      overlay.querySelector('.map-loading-label').textContent = spec.label;
    }
    if (spec.pattern === 'skeleton' && list) list.classList.add('list-loading');
    if (options && options.status) actionStatus(spec.label);

    var timeoutPromise = new Promise(function (_, reject) {
      timer = setTimeout(function () {
        if (controller) controller.abort();
        reject(new Error(T('umum.terlaluLama')));
      }, spec.timeout);
    });
    var taskPromise = Promise.resolve().then(function () {
      return task(controller ? controller.signal : null);
    });
    var promise = Promise.race([taskPromise, timeoutPromise]).then(function (value) {
      return new Promise(function (resolve) {
        var wait = Math.max(0, spec.min - (Date.now() - started));
        setTimeout(function () { resolve(value); }, reducedMotion ? 0 : wait);
      });
    }).catch(function (err) {
      if (options && options.onError) options.onError(err);
      else actionStatus((err && err.message) || T('umum.gagal'));
      return null;
    }).then(function (value) {
      clearTimeout(timer);
      clearInterval(stageTimer);
      lockedControls.forEach(function (entry) { entry.element.disabled = entry.disabled; });
      if (button) setButtonBusy(button, false);
      if (mapBusy && overlay) {
        overlay.hidden = true;
        overlay.setAttribute('aria-hidden', 'true');
      }
      if (list) list.classList.remove('list-loading');
      if (options && options.status) actionStatus('');
      if (activeActions[key] && activeActions[key].promise === promise) delete activeActions[key];
      return value;
    });
    activeActions[key] = { promise: promise, controller: controller };
    return promise;
  }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function haversineM(a, b) {
    var R = 6371000;
    var toRad = function (x) {
      return (x * Math.PI) / 180;
    };
    var dLat = toRad(b[0] - a[0]);
    var dLon = toRad(b[1] - a[1]);
    var lat1 = toRad(a[0]);
    var lat2 = toRad(b[0]);
    var h =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function categoryById(id) {
    if (!state.data) return null;
    for (var i = 0; i < state.data.kategori.length; i++) {
      if (state.data.kategori[i].id === id) return state.data.kategori[i];
    }
    return null;
  }

  function labelKategori(id) {
    if (T.ada('kategori.' + id)) return T('kategori.' + id);
    var cat = categoryById(id);
    return cat ? cat.label : id;
  }

  // Jarak garis lurus dari pengguna; pusat kecamatan bila lokasinya belum diketahui.
  function jarakM(item) {
    return haversineM(state.userPos || DEFAULT_CENTER, [item.lat, item.lon]);
  }

  function distanceText(item) {
    return T(state.userPos ? 'jarak.anda' : 'jarak.pusat', { jarak: formatJarak(jarakM(item)) });
  }

  // format-jam:mulai
  // Ubah opening_hours OSM (mis. "Mo-Fr 08:00-17:00") menjadi bahasa Indonesia
  // untuk tampilan saja; data/fasilitas.json tidak diubah.
  function formatJam(value) {
    var raw = String(value == null ? '' : value).trim();
    if (!raw) return '';

    var HARI = {};
    ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su', 'PH'].forEach(function (h) { HARI[h] = T('hari.' + h); });
    var POLA_HARI =
      '(?:Mo|Tu|We|Th|Fr|Sa|Su|PH)' +
      '(?:\\s*[-–]\\s*(?:Mo|Tu|We|Th|Fr|Sa|Su|PH))?' +
      '(?:\\s*,\\s*(?:Mo|Tu|We|Th|Fr|Sa|Su|PH)' +
      '(?:\\s*[-–]\\s*(?:Mo|Tu|We|Th|Fr|Sa|Su|PH))?)*';
    var aturanHari = new RegExp('^(' + POLA_HARI + ')(?:\\s+(.*))?$');
    var tokenHari = /\b(Mo|Tu|We|Th|Fr|Sa|Su|PH)\b/g;

    function hariIndonesia(expr) {
      return expr
        .replace(
          /\b(Mo|Tu|We|Th|Fr|Sa|Su|PH)\s*[-–]\s*(Mo|Tu|We|Th|Fr|Sa|Su|PH)\b/g,
          function (_, a, b) {
            if (a === 'Mo' && b === 'Su') return T('hari.setiap');
            return HARI[a] + '–' + HARI[b];
          }
        )
        .replace(tokenHari, function (_, d) {
          return HARI[d];
        })
        .replace(/\s*,\s*/g, ', ');
    }

    function jamIndonesia(teks) {
      return teks.replace(
        /(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})/g,
        function (_, a, b) {
          return a.replace(':', T('jam.pemisah')) + '–' + b.replace(':', T('jam.pemisah'));
        }
      );
    }

    var hasil = raw
      .split(';')
      .map(function (bagian) {
        var rule = bagian.trim().replace(/\s+/g, ' ');
        if (!rule) return '';
        if (/^24\s*\/\s*7$/.test(rule)) return T('jam.buka24');

        var cocok = rule.match(aturanHari);
        var hari = '';
        var sisa = rule;
        if (cocok) {
          hari = hariIndonesia(cocok[1]);
          sisa = (cocok[2] || '').trim();
        }

        if (/^(off|closed)$/i.test(sisa)) return (hari ? hari + ': ' : '') + T('jam.tutup');
        if (!sisa && hari) return hari;

        if (/\d{1,2}:\d{2}\s*[-–]\s*\d{1,2}:\d{2}/.test(sisa)) {
          var jam = jamIndonesia(sisa);
          return hari ? hari + ', ' + jam : jam;
        }

        return rule; // format lain (mis. sudah bahasa Indonesia) dibiarkan
      })
      .filter(Boolean);

    return hasil.length ? hasil.join('; ') : raw;
  }
  // format-jam:selesai

  var STATUS = {
    terverifikasi: T('status.terverifikasi'),
    'perlu-diperiksa': T('status.perlu'),
    belum: T('status.belum'),
  };

  // Data lama tanpa catatan = belum. "Terverifikasi" wajib punya sumber dan tanggal.
  function verifikasiOf(item) {
    var v = (state.verifikasi && state.verifikasi[item.id]) || {};
    var status = Object.prototype.hasOwnProperty.call(STATUS, v.status) ? v.status : 'belum';
    if (status === 'terverifikasi' && !(v.sumber && v.tanggal)) status = 'perlu-diperiksa';
    return { status: status, label: STATUS[status], catatan: v.catatan || '', tanggal: v.tanggal || '' };
  }

  function popupHtml(item) {
    var ver = verifikasiOf(item);
    var cat = categoryById(item.kategori);
    var html = '<h3>' + esc(item.nama) + '</h3>';
    html += '<p><span class="verif verif-' + ver.status + '">' + esc(ver.label) + '</span></p>';
    html += '<p>' + esc(labelKategori(item.kategori)) + ', ' + esc(distanceText(item)) + '</p>';
    if (ver.catatan) html += '<p>' + esc(T.nilai(ver.catatan)) + (ver.tanggal ? ' (' + esc(formatTanggalIso(ver.tanggal)) + ')' : '') + '</p>';
    if (item.alamat) html += '<p>' + esc(item.alamat) + '</p>';
    if (item.sumber_url && /^https:\/\//i.test(item.sumber_url)) {
      html += '<p><a href="' + esc(item.sumber_url) + '" target="_blank" rel="noopener">' + esc(T('umum.sumber', { sumber: item.sumber })) + '</a></p>';
    }
    if (item.telepon) {
      var tel = String(item.telepon).replace(/[^0-9+]/g, '');
      html += '<p>' + esc(T('kartu.telepon')) + ' <a href="tel:' + esc(tel) + '">' + esc(item.telepon) + '</a></p>';
    }
    if (item.jam) html += '<p>' + esc(T('kartu.jam', { jam: formatJam(item.jam) })) + '</p>';
    if (item.website && /^https?:\/\//i.test(item.website)) {
      html += '<p><a href="' + esc(item.website) + '" target="_blank" rel="noopener">' + esc(T('kartu.situs')) + '</a></p>';
    }
    html +=
      '<p><a href="https://www.openstreetmap.org/directions?to=' +
      encodeURIComponent(item.lat + ',' + item.lon) +
      '" target="_blank" rel="noopener">' + esc(T('kartu.osm')) + '</a></p>';
    return html;
  }

  // ---------- Lapisan & bangunan 3D ----------

  function ensureBuildings3D() {
    if (!styleReady) return;
    if (map.getLayer('building-3d') || map.getLayer('building-3d-fallback')) return;
    if (!map.getSource('openmaptiles')) return;
    try {
      map.addLayer({
        id: 'building-3d-fallback',
        type: 'fill-extrusion',
        source: 'openmaptiles',
        'source-layer': 'building',
        minzoom: 14,
        filter: ['!=', ['get', 'hide_3d'], true],
        paint: {
          'fill-extrusion-color': '#d9d2c4',
          'fill-extrusion-height': [
            'interpolate',
            ['linear'],
            ['zoom'],
            14,
            0,
            15,
            ['coalesce', ['get', 'render_height'], 6],
          ],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-opacity': 0.8,
        },
      });
    } catch (err) {
      // abaikan bila style tidak mendukung
    }
  }

  function setVis(layerIds, visible) {
    if (!styleReady) return; // diterapkan ulang oleh ensureOverlays saat gaya siap
    layerIds.forEach(function (id) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
    });
  }

  function applyCameraVisibility() {
    var visible = state.overlays.kamera !== false;
    state.cameraMarkerEls.forEach(function (el) {
      el.style.display = visible ? '' : 'none';
    });
    if (!visible) hideCameraPreviewCards();
    else scheduleCameraPreviewRefresh();
    jadwalkanKluster();
  }

  function applyOverlayVisibility() {
    setVis(['sungai-line'], state.overlays.sungai);
    setVis(['jalan-utama-line'], state.overlays.jalan);
    setVis(['batas-fill', 'batas-line'], state.overlays.batas);
    applyRiskVisibility();
    applyAdminVisibility();
    applyCameraVisibility();
    applyLaporanVisibility();
  }

  function applyRiskVisibility() {
    var showPantau = state.overlays.risiko !== false;
    var showDarurat = state.overlays.darurat !== false;
    setVis(['risiko-zona-fill', 'risiko-zona-line'], state.overlays.zona === true);
    state.riskEntries.forEach(function (entry) {
      var tampil = entry.kategori === 'darurat' ? showDarurat : showPantau;
      entry.el.style.display = tampil ? '' : 'none';
      if (!tampil && entry.popup && entry.popup.isOpen()) entry.marker.togglePopup();
    });
    jadwalkanKluster();
  }

  function ensureRiskLayers() {
    if (!styleReady || !state.risiko) return;
    var zona = (state.risiko.zona || []).filter(function (f) {
      return f && f.geometry;
    });
    if (!map.getSource('risiko-zona')) {
      map.addSource('risiko-zona', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: zona },
      });
    }
    if (!map.getLayer('risiko-zona-fill')) {
      map.addLayer({
        id: 'risiko-zona-fill',
        type: 'fill',
        source: 'risiko-zona',
        paint: { 'fill-color': '#2f8fe8', 'fill-opacity': 0.16 },
      });
    }
    if (!map.getLayer('risiko-zona-line')) {
      map.addLayer({
        id: 'risiko-zona-line',
        type: 'line',
        source: 'risiko-zona',
        paint: {
          'line-color': '#0f5da8',
          'line-width': 1.5,
          'line-dasharray': [2, 2],
          'line-opacity': 0.9,
        },
      });
    }
    applyRiskVisibility();
  }

  function applyAdminVisibility() {
    var show = state.overlays.admin === true && !!state.admin;
    setVis(['admin-kendal-fill', 'admin-kendal-line'], show);
    var zoomOk = typeof map.getZoom !== 'function' || map.getZoom() >= 12.6;
    state.adminEntries.forEach(function (entry) {
      var tampil = show && zoomOk;
      entry.el.style.display = tampil ? '' : 'none';
      if (!tampil && entry.popup && entry.popup.isOpen()) entry.marker.togglePopup();
    });
  }

  function ensureAdminLayers() {
    if (!styleReady || !state.admin) return;
    if (!map.getSource('admin-kendal')) {
      map.addSource('admin-kendal', {
        type: 'geojson',
        data: state.admin,
        tolerance: 0, // garis batas digambar apa adanya
        attribution: SUMBER_BATAS,
      });
    }
    if (!map.getLayer('admin-kendal-fill')) {
      map.addLayer({
        id: 'admin-kendal-fill',
        type: 'fill',
        source: 'admin-kendal',
        paint: {
          'fill-color': ['get', 'warna'],
          'fill-opacity': 0.32,
        },
      });
    }
    if (!map.getLayer('admin-kendal-line')) {
      map.addLayer({
        id: 'admin-kendal-line',
        type: 'line',
        source: 'admin-kendal',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#4a3f35',
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.8, 14, 1.3, 17, 2.2],
          'line-opacity': 0.8,
        },
      });
    }
    applyAdminVisibility();
  }

  function ensureRouteLayers() {
    if (!styleReady) return;
    if (!map.getSource('rute')) {
      map.addSource('rute', {
        type: 'geojson',
        data: state.route || { type: 'FeatureCollection', features: [] },
      });
    }
    if (!map.getLayer('rute-line')) {
      map.addLayer({
        id: 'rute-line',
        type: 'line',
        source: 'rute',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#0B5E7A',
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2, 16, 6],
          'line-opacity': 0.9,
        },
      });
    }
  }

  function setRouteData(gj) {
    if (!styleReady) return;
    ensureRouteLayers();
    var src = map.getSource('rute');
    if (src) src.setData(gj);
  }

  function ensureOverlays() {
    if (!styleReady) return;

    if (state.geo.sungai) {
      if (!map.getSource('sungai')) {
        map.addSource('sungai', { type: 'geojson', data: state.geo.sungai });
      }
      if (!map.getLayer('sungai-line')) {
        map.addLayer({
          id: 'sungai-line',
          type: 'line',
          source: 'sungai',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#2f8fe8',
            'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.6, 15, 1.6, 18, 3.6],
            'line-opacity': 0.8,
          },
        });
      }
    }

    if (state.geo.jalan) {
      if (!map.getSource('jalan-utama')) {
        map.addSource('jalan-utama', { type: 'geojson', data: state.geo.jalan });
      }
      if (!map.getLayer('jalan-utama-line')) {
        map.addLayer({
          id: 'jalan-utama-line',
          type: 'line',
          source: 'jalan-utama',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#ff8a00',
            'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.7, 15, 2.2, 18, 4.5],
            'line-opacity': 0.85,
          },
        });
      }
    }

    if (state.geo.batas) {
      if (!map.getSource('batas-perkiraan')) {
        map.addSource('batas-perkiraan', { type: 'geojson', data: state.geo.batas });
      }
      if (!map.getLayer('batas-fill')) {
        map.addLayer({
          id: 'batas-fill',
          type: 'fill',
          source: 'batas-perkiraan',
          paint: { 'fill-color': '#0B5E7A', 'fill-opacity': 0.07 },
        });
      }
      if (!map.getLayer('batas-line')) {
        map.addLayer({
          id: 'batas-line',
          type: 'line',
          source: 'batas-perkiraan',
          paint: {
            'line-color': '#0B5E7A',
            'line-width': 2,
            'line-dasharray': [3, 2],
            'line-opacity': 0.85,
          },
        });
      }
    }

    if (state.terrain) applyTerrainLayer();
    ensureAdminLayers();
    ensureRiskLayers();
    applyOverlayVisibility();
    gambarLingkaranGps();
    ensureRouteLayers();
    map.moveLayer('rute-line');
    if (state.route) setRouteData(state.route);
    if (state.is3D) ensureBuildings3D();
  }

  // ---------- Terrain bukit 3D (DEM AWS Terrain Tiles, gratis) ----------

  function applyTerrainLayer() {
    if (!styleReady) return;
    if (!map.getSource('terrain-dem')) {
      map.addSource('terrain-dem', {
        type: 'raster-dem',
        tiles: TERRAIN_TILES,
        encoding: 'terrarium',
        tileSize: 256,
        maxzoom: 15,
        attribution:
          'Elevation: <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener">AWS Terrain Tiles</a>',
      });
    }
    if (!map.getLayer('terrain-hillshade')) {
      map.addLayer({
        id: 'terrain-hillshade',
        type: 'hillshade',
        source: 'terrain-dem',
        paint: {
          'hillshade-exaggeration': 0.45,
          'hillshade-shadow-color': '#3a3428',
        },
      });
    }
    if (state.terrain) {
      map.setTerrain({ source: 'terrain-dem', exaggeration: TERRAIN_EXAGGERATION });
    }
  }

  function enableTerrain() {
    state.terrain = true;
    $('layerTerrain').checked = true;
    if (styleReady) applyTerrainLayer();
    if (!state.is3D) set3D(true);
  }

  function disableTerrain() {
    state.terrain = false;
    $('layerTerrain').checked = false;
    if (!styleReady) return;
    try {
      map.setTerrain(null);
    } catch (err) {
      // abaikan
    }
    if (map.getLayer('terrain-hillshade')) {
      try {
        map.removeLayer('terrain-hillshade');
      } catch (err) {
        // abaikan
      }
    }
    if (map.getSource('terrain-dem')) {
      try {
        map.removeSource('terrain-dem');
      } catch (err) {
        // abaikan
      }
    }
  }

  // Peta dasar gagal/terlalu lama dimuat (mis. offline): beri tahu dan sediakan coba lagi.
  var gayaPernahSiap = false;
  var timerGaya = null;

  function pesanPetaDasar() {
    tampilkanPesanPeta(
      T('peta.dasarGagal'),
      muatUlangGaya
    );
  }

  function tungguGaya() {
    clearTimeout(timerGaya);
    timerGaya = setTimeout(function () {
      if (!gayaPernahSiap && modePeta === '3d') pesanPetaDasar();
    }, 15000);
  }

  function muatUlangGaya() {
    tampilkanPesanPeta('');
    styleReady = false;
    tungguGaya();
    var gaya = STYLES[state.basemap];
    // Peta 2D tidak mengubah objek gaya; MapLibre bisa, jadi beri salinan.
    map.setStyle(typeof gaya === 'string' ? gaya : JSON.parse(JSON.stringify(gaya)), { diff: false });
  }

  map.on('style.load', function () {
    styleReady = true;
    if (modePeta === '3d') {
      gayaPernahSiap = true;
      clearTimeout(timerGaya);
      tampilkanPesanPeta('');
    }
    ensureOverlays();
  });
  // WebGL bisa terputus saat memori HP penuh. MapLibre mencoba memulihkan sendiri;
  // bila tidak pulih, tawarkan muat ulang.
  var timerKonteks = null;
  map.on('webglcontextlost', function () {
    styleReady = false;
    clearTimeout(timerKonteks);
    timerKonteks = setTimeout(function () {
      tampilkanPesanPeta(T('peta.berhenti'), muatUlangHalaman);
    }, 5000);
  });
  map.on('webglcontextrestored', function () {
    clearTimeout(timerKonteks);
    if ($('mapNoticeText').textContent === T('peta.berhenti')) tampilkanPesanPeta('');
  });
  map.on('ubin-gagal', pesanPetaDasar);
  map.on('ubin-siap', function () {
    if ($('mapNoticeText').textContent === T('peta.dasarGagal')) tampilkanPesanPeta('');
  });
  tungguGaya();

  function setBasemap(name) {
    if (!STYLES[name] || name === state.basemap) return;
    state.basemap = name;
    $('basemap').value = name;
    var style = typeof STYLES[name] === 'string' ? STYLES[name] : JSON.parse(JSON.stringify(STYLES[name]));
    runAction('map', { key: 'map-style' }, function () {
      styleReady = false;
      return new Promise(function (resolve, reject) {
        var settled = false;
        var done = function () {
          if (settled) return;
          settled = true;
          map.off('style.load', done);
          resolve(true);
        };
        map.once('style.load', done);
        map.setStyle(style, { diff: false });
      });
    });
  }

  function set3D(on) {
    state.is3D = on;
    $('btn3d').textContent = on ? T('tampilan.d2') : T('tampilan.d3');
    var hint = on
      ? T('tampilan.d3Aktif')
      : T('tampilan.d3Menu');
    if (on && state.basemap === 'satelit') hint += ' ' + T('tampilan.satelit');
    $('mapHint').textContent = hint;
    if (on) {
      ensureBuildings3D();
      map.easeTo({
        pitch: 60,
        bearing: -20,
        zoom: Math.max(map.getZoom(), 15.5),
        duration: 900,
        essential: true,
      });
    } else {
      map.easeTo({ pitch: 0, bearing: 0, duration: 800, essential: true });
    }
  }

  // ---------- Rute (OSRM) ----------

  function showRouteBox(text, menghitung) {
    if (!window.PKMotion) return fillRouteBox(text, menghitung);
    PKMotion.morph($('routeBox'), function () { fillRouteBox(text, menghitung); });
  }

  function fillRouteBox(text, menghitung) {
    var box = $('routeBox');
    box.textContent = '';
    var span = document.createElement('span');
    span.textContent = text;
    box.appendChild(span);
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = menghitung ? T('rute.batalkan') : T('rute.hapus');
    btn.addEventListener('click', function () {
      if (menghitung && activeActions.route && activeActions.route.controller) {
        activeActions.route.controller.abort();
        showRouteBox(T('rute.dibatalkan'));
        $('routeBox').classList.remove('route-loading');
      } else clearRoute();
    });
    box.appendChild(btn);
    box.hidden = false;
  }

  function clearRoute() {
    if (activeActions.route && activeActions.route.controller) activeActions.route.controller.abort();
    state.route = null;
    if (styleReady && map.getSource('rute')) {
      map.getSource('rute').setData({ type: 'FeatureCollection', features: [] });
    }
    var box = $('routeBox');
    box.textContent = '';
    box.hidden = true;
  }

  function routeTo(item) {
    var fromLatLon = state.userPos || DEFAULT_CENTER;
    var url =
      OSRM +
      '/route/v1/driving/' +
      fromLatLon[1] +
      ',' +
      fromLatLon[0] +
      ';' +
      item.lon +
      ',' +
      item.lat +
      '?overview=full&geometries=geojson&alternatives=false&steps=false';

    var routeButton = document.activeElement;
    if (activeActions.route) {
      if (activeActions.route.controller) activeActions.route.controller.abort();
      delete activeActions.route;
    }
    showRouteBox(T('rute.menghitungKe', { nama: item.nama }), true);
    $('routeBox').classList.add('route-loading');
    runAction('route', {
      key: 'route',
      button: routeButton && routeButton.tagName === 'BUTTON' ? routeButton : null,
      onError: function (err) {
        if (err && err.name === 'AbortError') return;
        $('routeBox').classList.remove('route-loading');
        catatMasalah('rute', err);
        showRouteBox(T('rute.gagal', { nama: item.nama }));
      }
    }, function (signal) {
      return fetch(url, { signal: signal }).then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        if (data.code !== 'Ok' || !data.routes || !data.routes.length) {
          throw new Error(data.message || data.code || 'rute tidak ditemukan');
        }
        var route = data.routes[0];
        var gj = {
          type: 'FeatureCollection',
          features: [{ type: 'Feature', properties: {}, geometry: route.geometry }],
        };
        state.route = gj;
        setRouteData(gj);

        var text = T(state.userPos ? 'rute.hasilAnda' : 'rute.hasilPusat', {
          nama: item.nama,
          km: Math.round(route.distance / 100) / 10,
          menit: Math.max(1, Math.round(route.duration / 60)),
        });
        showRouteBox(text);
        $('routeBox').classList.remove('route-loading');

        var coords = route.geometry.coordinates;
        var bounds = new GL.LngLatBounds(coords[0], coords[0]);
        coords.forEach(function (c) {
          bounds.extend(c);
        });
        map.fitBounds(bounds, {
          padding: 50,
          maxZoom: 17,
          duration: 800,
          pitch: state.is3D ? 45 : 0,
          bearing: state.is3D ? -20 : 0,
        });
        gulirKePeta();
      }).catch(function (err) {
        throw err;
      });
    });
  }

  // ---------- Panel: tab Daftar, Siaga, Info ----------

  // Pola tab ARIA: satu tab aktif, panah kiri/kanan berpindah.
  function pilihTab(id) {
    var tab = $(id);
    Array.prototype.forEach.call(tab.parentNode.children, function (t) {
      var aktif = t === tab;
      t.setAttribute('aria-selected', String(aktif));
      t.tabIndex = aktif ? 0 : -1;
      $(t.getAttribute('aria-controls')).hidden = !aktif;
    });
    segarkanBmkg();
  }

  function bukaPanel(id) {
    pilihTab(id);
    if (id === 'tabSiaga') segarkanLaporanJikaPerlu();
    var panel = $('daftar');
    panel.scrollTop = 0; // layar lebar: panel punya gulir sendiri
    if (window.innerWidth < 900) panel.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
  }

  document.querySelectorAll('[role="tablist"]').forEach(function (baris) {
    var tabs = Array.prototype.slice.call(baris.children);
    tabs.forEach(function (tab, i) {
      var buka = function (t) {
        if (baris.classList.contains('tabs-kecil')) pilihTab(t.id);
        else bukaPanel(t.id);
      };
      tab.addEventListener('click', function () { buka(tab); });
      tab.addEventListener('keydown', function (ev) {
        var tujuan = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[ev.key];
        if (tujuan === undefined) return;
        ev.preventDefault();
        var t = tabs[(tujuan + tabs.length) % tabs.length];
        t.focus({ preventScroll: true });
        buka(t);
      });
    });
  });

  // Tanda bahwa baris chip masih bisa digeser ke kanan.
  function tandaiLanjutanChip() {
    var c = $('chips');
    c.parentNode.classList.toggle('ada-lanjutan', c.scrollWidth - c.clientWidth - c.scrollLeft > 8);
  }
  $('chips').addEventListener('scroll', tandaiLanjutanChip, { passive: true });
  window.addEventListener('resize', tandaiLanjutanChip);

  // ---------- Panel daftar (HP): bergeser di atas peta yang menempel ----------

  function gulirKePeta() {
    window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
  }

  function panelTerbuka() {
    return $('daftar').getBoundingClientRect().top < window.innerHeight * 0.35;
  }

  function perbaruiPegangan() {
    var buka = panelTerbuka();
    $('panelGrip').setAttribute('aria-expanded', String(buka));
    $('panelGripText').textContent = buka ? T('panel.tutup') : T('panel.buka');
  }

  $('panelGrip').addEventListener('click', function () {
    if (panelTerbuka()) gulirKePeta();
    else $('daftar').scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
  });
  window.addEventListener('scroll', perbaruiPegangan, { passive: true });

  // ---------- Penanda & daftar fasilitas ----------

  // Menyorot kartu yang penandanya sedang terbuka, tanpa menggulir halaman.
  function selectCard(id) {
    state.selectedId = id;
    Array.prototype.forEach.call($('list').children, function (card) {
      card.classList.toggle('is-selected', id !== null && card.dataset.id === id);
    });
  }

  function createMarker(item) {
    var cat = categoryById(item.kategori);
    var el = document.createElement('div');
    el.className = 'marker-dot';
    el.style.backgroundColor = cat ? cat.warna : '#666666';
    el.dataset.kategori = item.kategori;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', item.nama + ', ' + labelKategori(item.kategori));
    var popup = new GL.Popup({ offset: 14, maxWidth: '280px' }).setHTML(popupHtml(item));
    popup.on('open', function () { el.classList.add('is-selected'); selectCard(item.id); });
    popup.on('close', function () {
      el.classList.remove('is-selected');
      if (state.selectedId === item.id) selectCard(null);
    });
    pantauPopup(popup, el);
    var marker = new GL.Marker({ element: el, anchor: 'center' })
      .setLngLat([item.lon, item.lat])
      .setPopup(popup);
    marker._el = el;
    return marker;
  }

  function allCategoryIds() {
    return state.data.kategori.map(function (k) {
      return k.id;
    });
  }

  // Dihitung sekali per fasilitas setelah data batas wilayah dimuat.
  function kelurahanItem(item) {
    if (!item.kelurahan) item.kelurahan = namaKelurahan(item.lat, item.lon);
    return item.kelurahan;
  }

  function cocokKelurahan(item) {
    return !state.kelurahan || kelurahanItem(item) === state.kelurahan;
  }

  // Padanan kata per jenis OpenStreetMap, Indonesia dan Inggris, agar "polisi"
  // atau "hospital" tetap menemukan tempat yang namanya berbeda.
  var PADANAN = {
    police: 'kantor polisi polres polsek police station',
    place_of_worship: 'tempat ibadah salat sholat prayer worship',
    hospital: 'rumah sakit rs rsud igd ugd hospital emergency',
    clinic: 'klinik clinic',
    doctors: 'dokter doctor',
    pharmacy: 'apotek apotik obat pharmacy',
    school: 'sekolah school',
    kindergarten: 'tk paud kindergarten',
    university: 'kampus universitas university campus',
    fuel: 'spbu pom bensin solar bbm petrol gas station fuel',
    bus_station: 'terminal bus station',
    marketplace: 'pasar market',
    supermarket: 'swalayan supermarket',
    bank: 'bank',
    atm: 'atm',
    park: 'taman park',
    pitch: 'lapangan olahraga sports field',
    stadium: 'stadion stadium',
    fire_station: 'pemadam kebakaran damkar fire station',
    bpbd: 'badan penanggulangan bencana daerah banjir disaster agency',
  };

  function kataCari(teks) {
    return teks.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  }

  // Setiap kata yang diketik harus menjadi awal salah satu kata pada data tempat.
  function cocokCari(item, kataQ) {
    if (!item._kata) {
      var cat = categoryById(item.kategori);
      var teks = [item.nama, item.alamat || '', cat ? cat.label : '', labelKategori(item.kategori), PADANAN[item.jenis] || ''].join(' ');
      if (/\b(mu[sh]+[ho]*l+a|muholl?a)/i.test(teks)) teks += ' mushola musala musholla mushalla';
      if (/\bmasjid/i.test(teks)) teks += ' mesjid mosque';
      item._kata = kataCari(teks);
    }
    return kataQ.every(function (q) {
      return item._kata.some(function (k) { return k.indexOf(q) === 0; });
    });
  }

  function visibleItems() {
    var q = kataCari(state.q);
    var items = state.data.items.filter(function (item) {
      if (!state.active.has(item.kategori) || !cocokKelurahan(item)) return false;
      return cocokCari(item, q);
    });

    items.sort(function (a, b) {
      if (state.sort === 'nama') return a.nama.localeCompare(b.nama, T.lokal);
      if (state.sort === 'kategori') {
        var byCat = labelKategori(a.kategori).localeCompare(labelKategori(b.kategori), T.lokal);
        if (byCat !== 0) return byCat;
      }
      return jarakM(a) - jarakM(b);
    });
    return items;
  }

  function syncMarkers(items) {
    var shown = new Set();
    items.forEach(function (item) {
      shown.add(item.id);
      if (!state.markers.has(item.id)) {
        state.markers.set(item.id, createMarker(item));
      }
      var marker = state.markers.get(item.id);
      if (!marker._labOnMap) {
        marker.addTo(map);
        marker._labOnMap = true;
      }
    });
    state.markers.forEach(function (marker, id) {
      if (!shown.has(id) && marker._labOnMap) {
        marker.remove();
        marker._labOnMap = false;
      }
    });
    jadwalkanKluster();
  }

  // ---------- Kelompok penanda berdekatan (cluster) ----------
  // Dihitung sendiri agar sama di peta 3D dan 2D. Laporan warga dikelompokkan
  // terpisah supaya kejadian tidak tersembunyi di antara fasilitas. Penanda yang
  // keterangannya sedang terbuka tidak pernah digabung.

  var JARAK_KLUSTER_PX = 44;
  var ZOOM_TANPA_KLUSTER = 17;
  var kluster = new Map();
  var timerKluster = null;

  function jadwalkanKluster() {
    clearTimeout(timerKluster);
    timerKluster = setTimeout(perbaruiKluster, 0);
  }

  function pantauPopup(popup, el) {
    popup.on('open', function () {
      if (window.innerWidth < 900) $('legenda').open = false; // legenda tidak menutupi keterangan
      jadwalkanKluster();
    });
    popup.on('close', function () {
      jadwalkanKluster();
      setTimeout(function () {
        if (document.activeElement === document.body && !document.querySelector('dialog[open]')) cobaFokus(el);
      }, 20);
    });
  }

  // Posisi piksel dunia (ubin 512 px); jaraknya tidak berubah saat peta digeser.
  function pikselDunia(lon, lat, zoom) {
    var skala = 512 * Math.pow(2, zoom);
    var s = Math.sin((lat * Math.PI) / 180);
    return [((lon + 180) / 360) * skala, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * skala];
  }

  function kelompokkan(anggota, zoom) {
    var hasil = [];
    if (zoom >= ZOOM_TANPA_KLUSTER) return anggota.map(function (a) { return [a]; });
    var titik = anggota.map(function (a) { return pikselDunia(a.lon, a.lat, zoom); });
    var dipakai = {};
    anggota.forEach(function (a, i) {
      if (dipakai[i]) return;
      var grup = [a];
      for (var j = i + 1; j < anggota.length; j++) {
        if (dipakai[j]) continue;
        if (Math.hypot(titik[i][0] - titik[j][0], titik[i][1] - titik[j][1]) < JARAK_KLUSTER_PX) {
          dipakai[j] = true;
          grup.push(anggota[j]);
        }
      }
      hasil.push(grup);
    });
    return hasil;
  }

  function anggotaKluster() {
    var umum = [];
    state.markers.forEach(function (marker, id) {
      var item = state.byId.get(id);
      if (item && marker._labOnMap) umum.push({ id: id, el: marker._el, popup: marker.getPopup(), lon: item.lon, lat: item.lat });
    });
    state.riskEntries.forEach(function (e, i) {
      umum.push({ id: 'r' + i, el: e.el, popup: e.popup, lon: e.data.lon, lat: e.data.lat });
    });
    state.cameraMarkerByPos.forEach(function (k, key) {
      umum.push({ id: 'k' + key, el: k.el, popup: k.popup, lon: k.lon, lat: k.lat });
    });
    var laporan = state.laporanEntries.map(function (e) {
      return { id: e.id, el: e.el, popup: e.popup, lon: e.data.lon, lat: e.data.lat };
    });
    var tampil = function (a) { return a.el.style.display !== 'none'; };
    return { umum: umum.filter(tampil), laporan: laporan.filter(tampil) };
  }

  function perbaruiKluster() {
    var zoom = map.getZoom();
    var semua = anggotaKluster();
    var baru = new Map();
    Object.keys(semua).forEach(function (jenis) {
      var bebas = [];
      semua[jenis].forEach(function (a) {
        a.el.classList.remove('di-kluster');
        if (!a.popup.isOpen()) bebas.push(a);
      });
      kelompokkan(bebas, zoom).forEach(function (grup) {
        if (grup.length < 2) return;
        grup.forEach(function (a) { a.el.classList.add('di-kluster'); });
        var kunci = jenis + ':' + grup.map(function (a) { return a.id; }).join('|');
        baru.set(kunci, kluster.get(kunci) || buatKluster(jenis, grup));
      });
    });
    kluster.forEach(function (marker, kunci) {
      if (!baru.has(kunci)) marker.remove();
    });
    kluster = baru;
  }

  function buatKluster(jenis, grup) {
    var el = document.createElement('div');
    el.className = 'marker-kluster marker-kluster-' + jenis;
    el.textContent = grup.length;
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.setAttribute('aria-label', T(jenis === 'laporan' ? 'peta.klusterLaporan' : 'peta.klusterTempat', { n: grup.length }));
    var tengah = [0, 0];
    grup.forEach(function (a) {
      tengah[0] += a.lon / grup.length;
      tengah[1] += a.lat / grup.length;
    });
    var buka = function (dariKeyboard) {
      // Perbesar sampai kelompok ini terpecah.
      var z = Math.floor(map.getZoom()) + 1;
      while (z < ZOOM_TANPA_KLUSTER && kelompokkan(grup, z).length < 2) z++;
      if (dariKeyboard) {
        map.once('moveend', function () {
          setTimeout(function () {
            var a = grup.find(function (x) { return !x.el.classList.contains('di-kluster'); });
            if (a) a.el.focus({ preventScroll: true });
          }, 50);
        });
      }
      map.easeTo({ center: tengah, zoom: z, duration: reducedMotion ? 0 : 500 });
    };
    el.addEventListener('click', function (ev) {
      ev.stopPropagation();
      buka(false);
    });
    el.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      ev.preventDefault();
      buka(true);
    });
    return new GL.Marker({ element: el, anchor: 'center' }).setLngLat(tengah).addTo(map);
  }

  map.on('zoomend', jadwalkanKluster);

  function titikKategori(cat) {
    var dot = risikoEl('span', 'dot');
    dot.setAttribute('aria-hidden', 'true');
    dot.style.backgroundColor = cat ? cat.warna : '#666666';
    if (cat) dot.dataset.kategori = cat.id;
    return dot;
  }

  function renderChips() {
    var box = $('chips');
    // Chip dibuat ulang: pertahankan fokus keyboard dan posisi geser.
    var fokus = Array.prototype.indexOf.call(box.children, document.activeElement);
    var geser = box.scrollLeft;
    box.textContent = '';

    var diKelurahan = state.data.items.filter(cocokKelurahan);
    var allActive = state.data.kategori.every(function (k) {
      return state.active.has(k.id);
    });

    var allChip = document.createElement('button');
    allChip.type = 'button';
    allChip.className = 'chip' + (allActive ? ' active' : '');
    allChip.textContent = T('daftar.semua', { n: diKelurahan.length });
    allChip.addEventListener('click', function () {
      runAction('filter', {}, function () {
        state.active = new Set(allCategoryIds());
        renderChips();
        render();
      });
    });
    allChip.setAttribute('aria-pressed', String(allActive));
    box.appendChild(allChip);

    state.data.kategori.forEach(function (cat) {
      var count = diKelurahan.filter(function (i) {
        return i.kategori === cat.id;
      }).length;
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip' + (state.active.has(cat.id) ? ' active' : '');
      chip.appendChild(titikKategori(cat));
      chip.appendChild(document.createTextNode(labelKategori(cat.id) + ' (' + count + ')'));
      chip.setAttribute('aria-pressed', String(!allActive && state.active.has(cat.id)));
      chip.addEventListener('click', function () {
        // Pilihan tunggal: ketuk chip = hanya kategori itu yang tampil.
        runAction('filter', {}, function () {
          state.active = new Set([cat.id]);
          renderChips();
          render();
        });
      });
      box.appendChild(chip);
    });
    box.scrollLeft = geser;
    tandaiLanjutanChip();
    if (fokus > -1 && box.children[fokus]) box.children[fokus].focus({ preventScroll: true });
  }

  function focusItem(item) {
    var marker = state.markers.get(item.id);
    if (marker && !marker._labOnMap) {
      marker.addTo(map);
      marker._labOnMap = true;
    }
    map.flyTo({
      center: [item.lon, item.lat],
      zoom: 17,
      pitch: state.is3D ? 60 : 0,
      bearing: state.is3D ? -20 : 0,
      speed: 0.8,
      essential: true,
    });
    if (marker) {
      var popup = marker.getPopup();
      if (popup && !popup.isOpen()) marker.togglePopup();
    }
    gulirKePeta();
  }

  function renderList(items) {
    var list = $('list');
    list.textContent = '';
    if (!items.length) {
      var empty = document.createElement('p');
      empty.className = 'empty';
      var adaDiKelurahan = state.data.items.some(cocokKelurahan);
      empty.textContent = !adaDiKelurahan
        ? T('daftar.kosongKelurahan', { nama: T.nilai(state.kelurahan) })
        : T('daftar.kosong');
      empty.style.gridColumn = '1 / -1';
      list.appendChild(empty);
      return;
    }

    items.forEach(function (item) {
      var cat = categoryById(item.kategori);
      var card = document.createElement('div');
      card.className = 'item' + (item.id === state.selectedId ? ' is-selected' : '');
      card.dataset.id = item.id;

      var head = document.createElement('div');
      head.className = 'item-head';

      var badge = document.createElement('span');
      badge.className = 'badge';
      badge.appendChild(titikKategori(cat));
      badge.appendChild(document.createTextNode(labelKategori(item.kategori)));
      head.appendChild(badge);

      var dist = document.createElement('span');
      dist.className = 'dist';
      dist.textContent = distanceText(item);
      head.appendChild(dist);
      card.appendChild(head);

      // Judul membuka peta; seluruh kartu ikut bisa diketuk (lihat bawah).
      var title = document.createElement('h3');
      if (modePeta === 'tanpa') title.textContent = item.nama;
      else {
        var btnJudul = document.createElement('button');
        btnJudul.type = 'button';
        btnJudul.className = 'item-judul';
        btnJudul.textContent = item.nama;
        btnJudul.setAttribute('aria-label', T('umum.lihatDiPeta', { nama: item.nama }));
        title.appendChild(btnJudul);
        card.addEventListener('click', function (ev) {
          if (ev.target.closest('a, summary, .actions') || (ev.target.closest('button') && ev.target !== btnJudul)) return;
          focusItem(item);
        });
      }
      card.appendChild(title);
      var ver = verifikasiOf(item);
      var status = document.createElement('p');
      var statusBadge = document.createElement('span');
      statusBadge.className = 'verif verif-' + ver.status;
      statusBadge.textContent = ver.label;
      status.appendChild(statusBadge);
      card.appendChild(status);

      var kel = kelurahanItem(item);
      // Alamat yang sudah menyebut kelurahannya tidak diulang.
      if (kel && item.alamat && item.alamat.indexOf(kel) !== -1) kel = '';
      if (kel) kel = kel === LUAR_KECAMATAN ? T('kartu.luar') : T('kartu.kelurahan', { nama: kel });
      var tempat = [item.alamat, kel].filter(Boolean).join('. ');
      if (tempat) card.appendChild(risikoEl('p', '', tempat));
      if (item.telepon) {
        var phone = document.createElement('p');
        phone.appendChild(document.createTextNode(T('kartu.telepon') + ' '));
        var telLink = document.createElement('a');
        telLink.className = 'tel';
        telLink.href = 'tel:' + String(item.telepon).replace(/[^0-9+]/g, '');
        telLink.textContent = item.telepon;
        phone.appendChild(telLink);
        card.appendChild(phone);
      }
      if (item.jam) {
        var jam = document.createElement('p');
        jam.textContent = T('kartu.jam', { jam: formatJam(item.jam) });
        card.appendChild(jam);
      }

      var actions = document.createElement('div');
      actions.className = 'actions';

      var btnRoute = document.createElement('button');
      btnRoute.type = 'button';
      btnRoute.className = 'primary';
      btnRoute.textContent = T('kartu.rute');
      btnRoute.setAttribute('aria-label', T('kartu.ruteKe', { nama: item.nama }));
      btnRoute.addEventListener('click', function () {
        routeTo(item);
      });
      actions.appendChild(btnRoute);

      var menu = risikoEl('details', 'kartu-menu');
      var pemicu = risikoEl('summary', '', '');
      pemicu.setAttribute('aria-label', T('kartu.lain', { nama: item.nama }));
      menu.appendChild(pemicu);
      var osm = risikoEl('a', '', T('kartu.osm'));
      osm.href = 'https://www.openstreetmap.org/directions?to=' + encodeURIComponent(item.lat + ',' + item.lon);
      osm.target = '_blank';
      osm.rel = 'noopener';
      menu.appendChild(osm);
      var btnReport = risikoEl('button', '', T('kartu.koreksi'));
      btnReport.type = 'button';
      btnReport.addEventListener('click', function () {
        menu.open = false;
        bukaKoreksi(item);
      });
      menu.appendChild(btnReport);
      actions.appendChild(menu);

      card.appendChild(actions);
      list.appendChild(card);
    });
  }

  function render() {
    if (!state.data) return;
    $('resetFilter').hidden = !state.q && !state.kelurahan && state.data.kategori.every(function (k) {
      return state.active.has(k.id);
    });
    var items = visibleItems();
    syncMarkers(items);
    renderList(items);
    $('info').textContent = T(state.userPos ? 'daftar.jumlahAnda' : 'daftar.jumlahPusat', { n: items.length, total: state.data.items.length });
  }

  function updateFooter() {
    var m = state.data.meta;
    var footer = $('footer');
    footer.textContent = '';
    var sumber = risikoEl('p', '', T('daftar.sumber', { tanggal: formatTanggalIso(m.diambil) }) + ' ');
    var link = risikoEl('a', '', T('daftar.lisensi'));
    link.href = 'https://www.openstreetmap.org/copyright';
    link.target = '_blank';
    link.rel = 'noopener';
    sumber.appendChild(link);
    footer.appendChild(sumber);
    var tambahan = state.jumlahTambahan || {};
    if (tambahan.sekolah) footer.appendChild(risikoEl('p', '', T('daftar.tambahan', { n: tambahan.sekolah })));
    if (tambahan.overture) footer.appendChild(risikoEl('p', '', T('daftar.overture', { n: tambahan.overture })));
    footer.appendChild(risikoEl('p', '', T('batas.kaki')));
  }

  // ---------- Lokasi pengguna ----------

  function setLocStatus(text) {
    var note = $('locNote');
    note.textContent = text || '';
    note.hidden = !text;
  }

  // ---------- Dialog dan fokus ----------
  // showModal menahan fokus di dalam dialog. Di sini: fokus masuk ke judul, lalu
  // kembali ke tombol asal. Tombol asal dicatat dari ketukan terakhir karena
  // sebagian browser tidak memberi fokus ke tombol yang diketuk.

  var pemicu = null;
  document.addEventListener('click', function (ev) {
    pemicu = ev.target.closest('button, a, summary') || pemicu;
  }, true);

  // Tombol di dalam dialog lain (mis. menu Lainnya) diganti tombol pembuka dialog itu.
  function tombolAsal(el) {
    var dlg = el && el.closest('dialog');
    return dlg ? dlg._asal || null : el;
  }

  function openSheet(dlg, asal) {
    dlg._kePeta = false;
    dlg._asal = asal || tombolAsal(pemicu);
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
    var judul = dlg.querySelector('h2');
    judul.tabIndex = -1;
    judul.focus({ preventScroll: true });
    pasangPenjaga();
  }

  // kePeta: dialog ditutup untuk menampilkan sesuatu di peta, jadi fokus ikut ke sana.
  function closeSheet(dlg, kePeta) {
    dlg._kePeta = !!kePeta;
    if (typeof dlg.close === 'function') dlg.close();
    else dlg.removeAttribute('open');
  }

  function cobaFokus(el) {
    if (!el || !el.isConnected) return false;
    el.focus({ preventScroll: true });
    return document.activeElement === el;
  }

  document.addEventListener('close', function (ev) {
    var dlg = ev.target;
    if (dlg.tagName !== 'DIALOG' || dlg.open) return;
    var asal = dlg._asal;
    dlg._asal = null;
    lepasPenjaga();
    if (document.querySelector('dialog[open]') || pemilih) return;
    if (dlg._kePeta && cobaFokus(document.querySelector('.maplibregl-popup-close-button, .leaflet-popup-close-button'))) return;
    var menu = asal && asal.closest('details');
    if (!cobaFokus(asal) && !cobaFokus(menu && menu.querySelector('summary'))) cobaFokus($('daftar'));
  }, true);

  // Tombol Kembali di HP: Chrome baru menutup dialog sendiri (CloseWatcher).
  // Browser lain dibantu satu entri riwayat selama ada dialog atau pemilih titik.
  var penjagaAktif = false;
  var lewatiPopstate = false;

  function pasangPenjaga() {
    if (window.CloseWatcher || penjagaAktif) return;
    history.pushState({ dialog: true }, '');
    penjagaAktif = true;
  }

  function lepasPenjaga() {
    if (!penjagaAktif) return;
    setTimeout(function () {
      if (!penjagaAktif || pemilih || document.querySelector('dialog[open]')) return;
      penjagaAktif = false;
      lewatiPopstate = true;
      history.back();
    }, 300);
  }

  window.addEventListener('popstate', function () {
    if (lewatiPopstate) {
      lewatiPopstate = false;
      return;
    }
    if (!penjagaAktif) return;
    penjagaAktif = false;
    if (pemilih) {
      tutupPemilih(false); // membuka lagi form asalnya
      return;
    }
    var terbuka = document.querySelectorAll('dialog[open]');
    if (terbuka.length) closeSheet(terbuka[terbuka.length - 1]);
  });

  // Escape menutup menu kartu atau keterangan di peta bila tidak ada dialog.
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape' || pemilih || document.querySelector('dialog[open]')) return;
    var menu = document.activeElement && document.activeElement.closest('.kartu-menu[open]');
    if (menu) {
      menu.open = false;
      menu.querySelector('summary').focus();
      return;
    }
    var semua = anggotaKluster();
    semua.umum.concat(semua.laporan, state.adminEntries).forEach(function (a) {
      if (a.popup.isOpen()) a.popup.remove();
    });
  });

  function geoErrorMessage(err) {
    var code = err && err.code;
    if (code === 1) {
      return T('lokasi.ditolak');
    }
    if (code === 2) {
      return T('lokasi.tempatTerbuka');
    }
    if (code === 3) {
      return T('lokasi.nyalakan');
    }
    return (
      T('lokasi.izinkan')
    );
  }

  function getPosition(opts) {
    return new Promise(function (resolve, reject) {
      navigator.geolocation.getCurrentPosition(resolve, reject, opts);
    });
  }

  function locate() {
    return runAction('locate', {
      button: $('fieldNear'),
      status: true,
      onError: function (err) { setLocStatus(err.message || T('lokasi.belum')); }
    }, function () {
      var host = (window.location && window.location.hostname) || '';
      var isLocal = host === 'localhost' || host === '::1' || /^127\./.test(host);
      var secure =
        window.isSecureContext === true ||
        (window.location && window.location.protocol === 'https:') ||
        isLocal;
      if (!secure) {
        return Promise.reject(
          new Error(T('lokasi.alamat'))
        );
      }
      if (!('geolocation' in navigator)) {
        return Promise.reject(new Error(T('lokasi.browser')));
      }
      setLocStatus(T('lokasi.mencariAnda'));
      return getPosition({ enableHighAccuracy: true, timeout: 12000, maximumAge: 0 })
        .catch(function (firstErr) {
          if (firstErr && firstErr.code === 1) throw firstErr;
          setLocStatus(T('lokasi.perkiraan'));
          return getPosition({ enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 });
        })
        .then(function (position) {
          var lat = position.coords.latitude;
          var lon = position.coords.longitude;
          state.userPos = [lat, lon];
          if (userMarker) userMarker.remove();
          var el = document.createElement('div');
          el.className = 'marker-user';
          userMarker = new GL.Marker({ element: el, anchor: 'center' })
            .setLngLat([lon, lat])
            .setPopup(
              new GL.Popup({ offset: 14 }).setHTML(
                '<h3>' + esc(T('lokasi.anda')) + '</h3><p>' + esc(T('lokasi.akurasi', { jarak: formatJarak(position.coords.accuracy || 0) })) + '</p>'
              )
            )
            .addTo(map);
          map.flyTo({ center: [lon, lat], zoom: 16, duration: 800, essential: true });
          state.markers.forEach(function (marker, id) {
            var item = state.byId.get(id);
            var popup = marker.getPopup();
            if (item && popup) popup.setHTML(popupHtml(item));
          });
          setLocStatus(T('lokasi.ditemukan', { jarak: formatJarak(position.coords.accuracy || 0) }));
          renderSiaga();
          render();
          return true;
        })
        .catch(function (err) {
          throw new Error(geoErrorMessage(err));
        });
    });
  }

  // ---------- Mode lapangan ----------

  function applyFieldMode(on) {
    document.documentElement.classList.toggle('field-mode', on);
    $('btnField').textContent = on ? T('tampilan.keluarLapangan') : T('tampilan.lapangan');
    try {
      localStorage.setItem(FIELD_KEY, on ? '1' : '0');
    } catch (err) {
      // abaikan
    }
  }

  // ---------- Kelurahan dari poligon batas wilayah ----------

  var LUAR_KECAMATAN = 'di luar Kecamatan Kendal'; // sama dengan backend/src/index.js

  function dalamRing(ring, lat, lon) {
    var dalam = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var a = ring[i];
      var b = ring[j];
      if (a[1] > lat !== b[1] > lat && lon < ((b[0] - a[0]) * (lat - a[1])) / (b[1] - a[1]) + a[0]) dalam = !dalam;
    }
    return dalam;
  }

  // Nama kelurahan, LUAR_KECAMATAN, atau '' bila data batas belum dimuat.
  function namaKelurahan(lat, lon) {
    if (!state.admin) return '';
    var cocok = state.admin.features.find(function (f) {
      var g = f.geometry;
      return (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).some(function (p) {
        return dalamRing(p[0], lat, lon) && !p.slice(1).some(function (r) { return dalamRing(r, lat, lon); });
      });
    });
    return cocok ? cocok.properties.nama : LUAR_KECAMATAN;
  }

  function isiPilihanKelurahan() {
    var nama = state.admin.features.map(function (f) { return f.properties.nama; });
    document.querySelectorAll('select[data-kelurahan]').forEach(function (sel) {
      while (sel.options.length > 1) sel.remove(1);
      nama.concat(LUAR_KECAMATAN).forEach(function (n) {
        sel.add(new Option(n === LUAR_KECAMATAN ? T('kartu.luar') : n, n));
      });
      sel.value = state.kelurahan;
    });
  }

  // Satu pilihan kelurahan untuk daftar fasilitas dan daftar laporan.
  function aturKelurahan(nama) {
    state.kelurahan = nama;
    document.querySelectorAll('select[data-kelurahan]').forEach(function (sel) { sel.value = nama; });
    if (state.data) {
      renderChips();
      render();
    }
    renderSiagaLaporan();
    segarkanBmkg();
    var f = state.admin && state.admin.features.find(function (x) { return x.properties.nama === nama; });
    var kotak = f && hitungBoundsGeometri(f.geometry);
    if (kotak) map.fitBounds(new GL.LngLatBounds(kotak[0], kotak[1]), { padding: 30, maxZoom: 15, duration: reducedMotion ? 0 : 600 });
  }

  // ---------- Pemilih titik: pin tetap di tengah, peta yang digeser ----------
  // Koordinat selalu dibaca dari ujung pin (tengah wadah peta). Tidak ada titik
  // yang dianggap terpilih sebelum pengguna menggeser peta atau memakai GPS.

  // Sama dengan BOUNDS_KENDAL di backend/src/index.js.
  var BATAS_LAPOR = { minLat: -6.961, maxLat: -6.878, minLon: 110.18, maxLon: 110.243 };
  var ZOOM_PILIH = 15; // lebih jauh dari ini satu piksel sudah beberapa meter
  var AKURASI_CUKUP_M = 50;
  var pemilih = null;

  function dalamBatasLapor(lat, lon) {
    return lat >= BATAS_LAPOR.minLat && lat <= BATAS_LAPOR.maxLat && lon >= BATAS_LAPOR.minLon && lon <= BATAS_LAPOR.maxLon;
  }

  // Posisi ujung pin di dalam wadah peta, diukur dari layar (bukan diasumsikan di tengah).
  function posisiUjungPin() {
    var pin = $('pickPin').getBoundingClientRect();
    var wadah = map.getContainer();
    var w = wadah.getBoundingClientRect();
    return [
      pin.left + pin.width / 2 - w.left - wadah.clientLeft,
      pin.top + (pin.height * 47) / 48 - w.top - wadah.clientTop, // ujung gambar di y=47 dari 48
    ];
  }

  function ujungPin() {
    return map.unproject(posisiUjungPin());
  }

  // opsi: { gps: bool, awal: lokasi|null, selesai: fn(lokasi), batal: fn }
  function bukaPemilih(opsi) {
    if (pemilih || modePeta === 'tanpa') return;
    var tengah = map.getCenter();
    var awal = opsi.awal
      ? [opsi.awal.lon, opsi.awal.lat]
      : dalamBatasLapor(tengah.lat, tengah.lng) ? [tengah.lng, tengah.lat] : CENTER_LNGLAT;
    pemilih = { opsi: opsi, siap: !!opsi.awal, asal: awal, gps: null, pesan: '', mencari: false, penjaga: null, tahan: true };
    hideCameraPreviewCards();
    document.body.classList.add('memilih-titik');
    ['.app-header', '#fieldBar', '#daftar'].forEach(function (s) { document.querySelector(s).inert = true; });
    $('pickBar').hidden = false;
    $('pickPin').removeAttribute('hidden');
    window.scrollTo(0, 0);
    arahkanPemilih({ center: awal, zoom: opsi.awal ? Math.max(map.getZoom(), 17) : Math.min(Math.max(map.getZoom(), 14), 17), pitch: 0, bearing: 0 });
    // Tombol kembali di Android membatalkan pilihan, bukan menutup situs.
    if (window.CloseWatcher) {
      try {
        pemilih.penjaga = new CloseWatcher();
        pemilih.penjaga.onclose = function () { tutupPemilih(false); };
      } catch (err) {
        pemilih.penjaga = null;
      }
    }
    perbaruiPemilih();
    $('pickBar').focus({ preventScroll: true });
    if (opsi.gps) cariGpsPemilih();
  }

  // Memindahkan peta oleh program; peristiwa 'move' di tengah prosesnya diabaikan.
  function arahkanPemilih(tujuan) {
    pemilih.tahan = true;
    pemilih.asal = tujuan.center;
    map.resize();
    map.jumpTo(tujuan);
    pemilih.tahan = false;
  }

  function perbaruiPemilih() {
    if (!pemilih || pemilih.tahan) return;
    var p = ujungPin();
    if (!p) return;
    // Hanya geseran pengguna yang dihitung: pusat peta menjauh dari posisi terakhir yang diatur program.
    var c = map.getCenter();
    var kini = map.project([c.lng, c.lat]);
    var asal = map.project(pemilih.asal);
    if (kini && asal && Math.hypot(kini.x - asal.x, kini.y - asal.y) > 4) {
      pemilih.siap = true;
      if (pemilih.gps) pemilih.gps.digeser = true;
    }
    var jauh = !dalamBatasLapor(p.lat, p.lng);
    var kecil = map.getZoom() < ZOOM_PILIH - 0.01;
    var teks;
    if (pemilih.mencari) teks = T('lokasi.mencariAnda');
    else if (jauh) teks = (pemilih.pesan ? pemilih.pesan + ' ' : '') + T('titik.jauh');
    else if (!pemilih.siap) teks = (pemilih.pesan ? pemilih.pesan + ' ' : '') + T('titik.geser');
    else {
      var kel = namaKelurahan(p.lat, p.lng);
      teks = kel ? T('titik.ujung', { nama: T.nilai(kel) }) : T('titik.ujungSiap');
      if (kecil) teks += ' ' + T('titik.perbesarDulu');
      else if (pemilih.gps && !pemilih.gps.digeser) {
        teks += ' ' + T('titik.akurasi', { jarak: formatJarak(pemilih.gps.akurasi) }) +
          (pemilih.gps.akurasi > AKURASI_CUKUP_M ? ' ' + T('titik.kurangTepat') : '');
      }
    }
    if ($('pickInfo').textContent !== teks) $('pickInfo').textContent = teks;
    $('pickOk').textContent = kecil && !jauh ? T('titik.perbesar') : T('titik.pakai');
    $('pickOk').disabled = pemilih.mencari || jauh || (!pemilih.siap && !kecil);
  }

  // GPS akurasi tinggi dulu; bila gagal (bukan karena izin), pakai perkiraan jaringan.
  function ambilGps() {
    if (!('geolocation' in navigator) || window.isSecureContext === false) {
      return Promise.reject(new Error(T('lokasi.browser')));
    }
    return getPosition({ enableHighAccuracy: true, timeout: 15000, maximumAge: 0 })
      .catch(function (err) {
        if (err && err.code === 1) throw err;
        return getPosition({ enableHighAccuracy: false, timeout: 10000, maximumAge: 30000 });
      })
      .then(function (pos) {
        return { lat: pos.coords.latitude, lon: pos.coords.longitude, akurasi: Math.round(pos.coords.accuracy || 0) };
      })
      .catch(function (err) {
        catatMasalah('gps', err);
        throw new Error(err && err.code === 1 ? T('lokasi.ditolakSingkat') : T('lokasi.belumAnda'));
      });
  }

  function cariGpsPemilih() {
    var sesi = pemilih;
    if (!sesi || sesi.mencari) return;
    sesi.mencari = true;
    sesi.pesan = '';
    $('pickGps').disabled = true;
    perbaruiPemilih();
    ambilGps()
      .then(function (g) {
        if (pemilih !== sesi) return;
        if (!dalamBatasLapor(g.lat, g.lon)) {
          sesi.pesan = T('lokasi.luar');
          return;
        }
        sesi.gps = g;
        sesi.siap = true;
        aturLingkaranGps(g);
        arahkanPemilih({ center: [g.lon, g.lat], zoom: g.akurasi <= AKURASI_CUKUP_M ? 17.5 : g.akurasi <= 200 ? 16 : ZOOM_PILIH });
      })
      .catch(function (err) {
        sesi.pesan = err.message;
      })
      .then(function () {
        sesi.mencari = false;
        $('pickGps').disabled = false;
        perbaruiPemilih();
      });
  }

  // Lingkaran akurasi GPS digambar dalam meter, jadi ikut skala peta.
  function aturLingkaranGps(g) {
    var titik = [];
    if (g) {
      for (var i = 0; i <= 48; i++) {
        var s = (i / 48) * 2 * Math.PI;
        titik.push([
          g.lon + (g.akurasi * Math.sin(s)) / (111320 * Math.cos((g.lat * Math.PI) / 180)),
          g.lat + (g.akurasi * Math.cos(s)) / 111320,
        ]);
      }
    }
    state.geo.akurasi = {
      type: 'FeatureCollection',
      features: g ? [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [titik] } }] : [],
    };
    gambarLingkaranGps();
  }

  function gambarLingkaranGps() {
    if (!styleReady || !state.geo.akurasi) return;
    if (map.getSource('akurasi-gps')) {
      map.getSource('akurasi-gps').setData(state.geo.akurasi);
      return;
    }
    map.addSource('akurasi-gps', { type: 'geojson', data: state.geo.akurasi });
    map.addLayer({ id: 'akurasi-gps-fill', type: 'fill', source: 'akurasi-gps', paint: { 'fill-color': '#0B5E7A', 'fill-opacity': 0.15 } });
    map.addLayer({ id: 'akurasi-gps-line', type: 'line', source: 'akurasi-gps', paint: { 'line-color': '#0B5E7A', 'line-width': 2, 'line-opacity': 0.9 } });
  }

  function tutupPemilih(pakai) {
    var sesi = pemilih;
    if (!sesi) return;
    var p = pakai ? ujungPin() : null;
    pemilih = null;
    if (sesi.penjaga) {
      sesi.penjaga.onclose = null;
      sesi.penjaga.destroy();
    }
    aturLingkaranGps(null);
    document.body.classList.remove('memilih-titik');
    ['.app-header', '#fieldBar', '#daftar'].forEach(function (s) { document.querySelector(s).inert = false; });
    $('pickBar').hidden = true;
    $('pickPin').setAttribute('hidden', '');
    $('pickGps').disabled = false;
    map.resize();
    if (state.is3D) map.easeTo({ pitch: 60, bearing: -20, duration: 0 });
    if (!p) {
      sesi.opsi.batal();
      return;
    }
    var dariGps = sesi.gps && !sesi.gps.digeser;
    sesi.opsi.selesai({
      metode: dariGps ? 'gps' : 'peta',
      lat: Number(p.lat.toFixed(6)),
      lon: Number(p.lng.toFixed(6)),
      akurasi: dariGps ? sesi.gps.akurasi : null,
    });
  }

  $('pickOk').addEventListener('click', function () {
    if (map.getZoom() < ZOOM_PILIH - 0.01) map.easeTo({ zoom: 16.5, duration: reducedMotion ? 0 : 400 });
    else tutupPemilih(true);
  });
  $('pickGps').addEventListener('click', cariGpsPemilih);
  $('pickBatal').addEventListener('click', function () { tutupPemilih(false); });
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape' || !pemilih) return;
    ev.preventDefault(); // tanpa ini Escape yang sama ikut menutup form yang baru dibuka lagi
    tutupPemilih(false);
  });
  ['move', 'moveend', 'zoomend'].forEach(function (nama) { map.on(nama, perbaruiPemilih); });

  // Dipakai kedua form. Tanpa peta, GPS langsung dipakai apa adanya.
  function mintaTitik(dlg, opsi, info) {
    if (modePeta !== 'tanpa') {
      var asal = dlg._asal;
      closeSheet(dlg);
      bukaPemilih({
        gps: opsi.gps,
        awal: opsi.awal,
        selesai: function (lokasi) { openSheet(dlg, asal); opsi.selesai(lokasi); },
        batal: function () { openSheet(dlg, asal); opsi.batal(); },
      });
      return;
    }
    info(T('lokasi.mencariAnda'));
    ambilGps()
      .then(function (g) {
        if (!dalamBatasLapor(g.lat, g.lon)) throw new Error(T('lokasi.luar'));
        opsi.selesai({ metode: 'gps', lat: g.lat, lon: g.lon, akurasi: g.akurasi });
      })
      .catch(function (err) { info(err.message + ' ' + T('lokasi.tulisSaja')); });
  }

  function teksLokasi(lokasi, patokan) {
    if (!lokasi) return patokan ? T('titik.patokan', { patokan: patokan }) : T('titik.belum');
    if (lokasi.metode === 'fasilitas') return lokasi.nama;
    return T(lokasi.metode === 'gps' ? 'titik.dariGps' : 'titik.pilihan', {
      nama: T.nilai(namaKelurahan(lokasi.lat, lokasi.lon)) || T('titik.diPeta'),
      jarak: formatJarak(lokasi.akurasi),
    });
  }

  // ---------- Lapor kejadian ----------

  // Kategori sama dengan KEJADIAN di backend/src/index.js; masa tampil diatur server.
  var KEJADIAN = {
    banjir: { label: T('kejadian.banjir'), ikon: 'M5 12l7-7 7 7M8 10v3M16 10v3M3 17c2 0 2-1.5 4.5-1.5S10 17 12 17s2-1.5 4.5-1.5S19 17 21 17M3 21c2 0 2-1.5 4.5-1.5S10 21 12 21s2-1.5 4.5-1.5S19 21 21 21' },
    kebakaran: { label: T('kejadian.kebakaran'), ikon: 'M12 3c1 4 6 6 6 11a6 6 0 0 1-12 0c0-2 1-3.5 2-4.5 0 2 1 3 2 3 1-3 0-6 2-9.5z' },
    macet: { label: T('kejadian.macet'), ikon: 'M5 11l2-5h10l2 5M3 11h18v6H3zM6 17v2.5M18 17v2.5M7 14h.01M17 14h.01' },
    kecelakaan: { label: T('kejadian.kecelakaan'), ikon: 'M12 2l2.5 5.5L20 5l-2 5.5 4 2.5-5 1 1 6-5-3.5L8.5 21 8 15.5 2 14l4.5-3L4 5.5l5.5 2z' },
    'jalan-rusak': { label: T('kejadian.jalan-rusak'), ikon: 'M7 3 3 21M17 3l4 18M12 3v3M12 18v3M8.5 12c1-2 6-2 7 0s-6 3-7 0z' },
    'pohon-tumbang': { label: T('kejadian.pohon-tumbang'), ikon: 'M3 20h18M5 20l8-7M11 8a4 4 0 0 1 6-3 4 4 0 0 1 4 6 4 4 0 0 1-5 4 4 4 0 0 1-5-7z' },
    'listrik-padam': { label: T('kejadian.listrik-padam'), ikon: 'M13 2 5 14h6l-1 8 8-12h-6z' },
    'lampu-jalan-mati': { label: T('kejadian.lampu-jalan-mati'), ikon: 'M7 21V8a4 4 0 0 1 8 0M11 8h8l-1.5 4h-5zM4 21h6' },
    sampah: { label: T('kejadian.sampah'), ikon: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6' },
    lainnya: { label: T('kejadian.lainnya'), ikon: 'M4 5h16v11H9l-5 4zM8 10.5h.01M12 10.5h.01M16 10.5h.01' },
  };
  var PERLU_TELEPON = ['kebakaran', 'kecelakaan'];
  var lapor = { langkah: 1, kategori: '', lokasi: null, patokan: '', mengirim: false, idTerakhir: '' };

  function ikonKejadian(kategori) {
    return ikonSvg((KEJADIAN[kategori] || KEJADIAN.lainnya).ikon);
  }

  function ikonSvg(bentuk) {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'ikon-kejadian');
    svg.setAttribute('aria-hidden', 'true');
    var path = document.createElementNS(NS, 'path');
    path.setAttribute('d', bentuk);
    svg.appendChild(path);
    return svg;
  }

  Object.keys(KEJADIAN).forEach(function (id) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.kategori = id;
    btn.appendChild(ikonKejadian(id));
    btn.appendChild(document.createTextNode(KEJADIAN[id].label));
    btn.addEventListener('click', function () {
      lapor.kategori = id;
      langkahLapor(lapor.lokasi || lapor.patokan ? 3 : 2);
    });
    $('lKategori').appendChild(btn);
  });

  function langkahLapor(n) {
    lapor.langkah = n;
    [1, 2, 3].forEach(function (i) { $('lapor' + i).hidden = i !== n; });
    $('lIsi').hidden = false;
    $('lSelesai').hidden = true;
    var k = KEJADIAN[lapor.kategori];
    $('lDarurat').hidden = n === 1 || PERLU_TELEPON.indexOf(lapor.kategori) === -1;
    $('lLangkah').textContent = T('lapor.langkah' + n, { kejadian: k ? k.label.toLowerCase() : '' });
    Array.prototype.forEach.call($('lKategori').children, function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.kategori === lapor.kategori));
    });
    $('lPeta').hidden = modePeta === 'tanpa';
    $('lLokasiInfo').hidden = true;
    if (n === 3) {
      $('lRingkasKategori').textContent = k.label;
      $('lRingkasLokasi').textContent = teksLokasi(lapor.lokasi, lapor.patokan);
      $('lKetLabel').textContent = lapor.kategori === 'lainnya' ? T('lapor.keteranganWajib') : T('lapor.keterangan');
      $('lKet').required = lapor.kategori === 'lainnya';
      siapkanTurnstile('lTurnstile');
    }
    galat('lError', '');
    $('laporDialog').scrollTop = 0;
    if ($('laporDialog').open) $('lLangkah').focus({ preventScroll: true });
  }

  function kosongkanLapor() {
    lapor.kategori = '';
    lapor.lokasi = null;
    lapor.patokan = '';
    $('lKet').value = '';
    $('lPatokan').value = '';
    bukaPatokan(false);
    $('lSalin').hidden = true;
    tombolKirim(UI_LAPOR, 'siap');
  }

  function bukaLapor() {
    if (pemilih) return;
    // Laporan yang belum terkirim dilanjutkan; setelah terkirim mulai dari awal.
    if (!$('lSelesai').hidden || !lapor.kategori) {
      kosongkanLapor();
      langkahLapor(1);
    } else langkahLapor(lapor.langkah);
    openSheet($('laporDialog'));
  }

  function bukaPatokan(buka) {
    $('lPatokanBox').hidden = !buka;
    $('lTulis').setAttribute('aria-expanded', String(buka));
    galat('lPatokanError', '');
    if (buka) $('lPatokan').focus();
  }

  function pilihTitikLapor(gps) {
    mintaTitik($('laporDialog'), {
      gps: gps,
      awal: gps ? null : lapor.lokasi,
      selesai: function (lokasi) {
        lapor.lokasi = lokasi;
        lapor.patokan = '';
        langkahLapor(3);
      },
      batal: function () { langkahLapor(2); },
    }, function (teks) {
      $('lLokasiInfo').textContent = teks;
      $('lLokasiInfo').hidden = false;
    });
  }

  $('lGps').addEventListener('click', function () { pilihTitikLapor(true); });
  $('lPeta').addEventListener('click', function () { pilihTitikLapor(false); });
  $('lTulis').addEventListener('click', function () { bukaPatokan($('lPatokanBox').hidden); });
  $('lPatokanBox').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var teks = $('lPatokan').value.trim();
    if (teks.length < 3) {
      galat('lPatokanError', T('lapor.patokanPendek'), 'lPatokan');
      return;
    }
    lapor.patokan = teks;
    lapor.lokasi = null;
    langkahLapor(3);
  });
  $('lKembali').addEventListener('click', function () { langkahLapor(1); });
  $('lUbahKategori').addEventListener('click', function () { langkahLapor(1); });
  $('lUbahLokasi').addEventListener('click', function () { langkahLapor(2); });
  $('lTutup').addEventListener('click', function () { closeSheet($('laporDialog')); });
  $('lLagi').addEventListener('click', function () {
    kosongkanLapor();
    langkahLapor(1);
  });
  $('lLihat').addEventListener('click', function () {
    closeSheet($('laporDialog'), state.laporanById.has(lapor.idTerakhir));
    if (state.laporanById.has(lapor.idTerakhir)) fokusLaporan(lapor.idTerakhir);
    else {
      if (state.kelurahan) aturKelurahan('');
      pilihTab('tabLaporan');
      bukaPanel('tabSiaga');
    }
  });
  $('lSalin').addEventListener('click', function () {
    closeSheet($('laporDialog'));
    bukaSalin(teksLaporanKejadian());
  });
  $('lapor3').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var ket = $('lKet').value.trim();
    if (lapor.kategori === 'lainnya' && ket.length < 5) {
      galat('lError', T('lapor.isiDulu'), 'lKet');
      return;
    }
    kirimForm(UI_LAPOR, {
      jenis: 'kejadian',
      kategori: lapor.kategori,
      deskripsi: ket,
      lat: lapor.lokasi ? lapor.lokasi.lat : null,
      lon: lapor.lokasi ? lapor.lokasi.lon : null,
      location_text: lapor.patokan,
      location_method: lapor.lokasi ? lapor.lokasi.metode : 'patokan',
      accuracy_m: lapor.lokasi ? lapor.lokasi.akurasi : null,
    }, teksLaporanKejadian, function (item) {
      lapor.idTerakhir = item ? item.id : '';
      $('lSukses').textContent = T('lapor.terkirim') +
        (item ? ' ' + T('lapor.sampai', { waktu: formatWaktuIso(item.expires_at) }) : '');
      $('lIsi').hidden = true;
      $('lSelesai').hidden = false;
      $('lSukses').focus();
      kosongkanLapor();
    });
  });

  function barisLokasi(lokasi, patokan) {
    var baris = [];
    if (lokasi) {
      var ll = lokasi.lat.toFixed(5) + '/' + lokasi.lon.toFixed(5);
      baris.push(T.id('arsip.koordinat', { nilai: ll.replace('/', ', ') }));
      baris.push(T.id('arsip.peta', { nilai: 'https://www.openstreetmap.org/?mlat=' + lokasi.lat.toFixed(5) + '&mlon=' + lokasi.lon.toFixed(5) + '#map=18/' + ll }));
    }
    if (patokan) baris.push(T.id('titik.patokan', { patokan: patokan }));
    return baris;
  }

  function teksLaporanKejadian() {
    var judul = T.id('arsip.kejadian', { nama: T.id('kejadian.' + lapor.kategori) });
    var ket = $('lKet').value.trim();
    return {
      judul: judul,
      text: [judul].concat(barisLokasi(lapor.lokasi, lapor.patokan), ket ? T.id('arsip.keterangan', { nilai: ket }) : []).join('\n'),
    };
  }

  // ---------- Koreksi data peta ----------

  var koreksi = { lokasi: null, berisi: false, idData: '' };
  var TOMBOL_CARA = { gps: 'cGps', peta: 'cPeta', fasilitas: 'cFas', patokan: 'cTulis' };

  function tandaiCara(metode) {
    Object.keys(TOMBOL_CARA).forEach(function (m) {
      $(TOMBOL_CARA[m]).setAttribute('aria-pressed', String(m === metode));
    });
    $('cPatokanLabel').textContent = metode === 'patokan' ? T('koreksi.patokanWajib') : T('koreksi.patokanBoleh');
  }

  function aturLokasiKoreksi(lokasi) {
    koreksi.lokasi = lokasi;
    if (lokasi) koreksi.berisi = true;
    tandaiCara(lokasi ? lokasi.metode : '');
    $('cHapusTitik').hidden = !lokasi;
    $('cLokasiInfo').textContent = teksLokasi(lokasi, '');
  }

  function pilihTitikKoreksi(gps) {
    bukaCariFasilitas(false);
    mintaTitik($('contribDialog'), {
      gps: gps,
      awal: gps ? null : koreksi.lokasi,
      selesai: function (lokasi) {
        aturLokasiKoreksi(lokasi);
        $(TOMBOL_CARA[lokasi.metode]).focus();
      },
      batal: function () { $(gps ? 'cGps' : 'cPeta').focus(); },
    }, function (teks) { $('cLokasiInfo').textContent = teks; });
  }

  function bukaCariFasilitas(buka) {
    $('cFasPanel').hidden = !buka;
    $('cFas').setAttribute('aria-expanded', String(buka));
    if (buka) isiHasilFasilitas();
    else $('cCariFas').value = '';
  }

  function isiHasilFasilitas() {
    var box = $('cHasilFas');
    var q = $('cCariFas').value.trim().toLowerCase();
    box.textContent = '';
    var cocok = ((state.data && state.data.items) || []).filter(function (i) {
      return !q || i.nama.toLowerCase().indexOf(q) !== -1;
    });
    cocok.sort(function (a, b) { return a.nama.localeCompare(b.nama, T.lokal); });
    cocok.slice(0, 6).forEach(function (item) {
      var cat = categoryById(item.kategori);
      var btn = risikoEl('button', '', '');
      btn.type = 'button';
      btn.appendChild(risikoEl('strong', '', item.nama));
      btn.appendChild(risikoEl('span', '', labelKategori(item.kategori)));
      btn.addEventListener('click', function () {
        if (!$('cNama').value.trim()) $('cNama').value = item.nama;
        bukaCariFasilitas(false);
        aturLokasiKoreksi({ metode: 'fasilitas', lat: item.lat, lon: item.lon, id: item.id, nama: item.nama });
        $('cFas').focus();
      });
      box.appendChild(btn);
    });
    if (!cocok.length) {
      box.appendChild(risikoEl('p', 'hint', state.data
        ? T('koreksi.takAda')
        : T('koreksi.belumDimuat')));
    } else if (cocok.length > 6) {
      box.appendChild(risikoEl('p', 'hint', T('koreksi.sisa', { n: cocok.length - 6 })));
    }
  }

  function fillCategorySelect() {
    var sel = $('cKategori');
    sel.textContent = '';
    state.data.kategori.forEach(function (k) { sel.add(new Option(labelKategori(k.id), k.label)); });
    sel.add(new Option(T('kategori.lainnya'), T('kategori.lainnya')));
  }

  function syncPerubahan() {
    $('cPerubahanWrap').hidden = $('cJenis').value !== 'koreksi';
  }

  function kosongkanKoreksi() {
    $('contribForm').reset();
    koreksi.idData = '';
    aturLokasiKoreksi(null);
    bukaCariFasilitas(false);
    koreksi.berisi = false;
    syncPerubahan();
    $('cSalin').hidden = true;
    tombolKirim(UI_KOREKSI, 'siap');
  }

  function bukaKoreksi(item) {
    // Isi yang belum terkirim dipertahankan, kecuali dibuka dari kartu fasilitas.
    if (item || !koreksi.berisi) kosongkanKoreksi();
    galat('cError', '');
    $('cSukses').hidden = true;
    $('cPeta').hidden = modePeta === 'tanpa';
    if (!$('cKategori').options.length && state.data) fillCategorySelect();
    if (item) {
      var cat = categoryById(item.kategori);
      $('cJenis').value = 'koreksi';
      $('cNama').value = item.nama;
      $('cKategori').value = cat ? cat.label : /* nilai */ 'Lainnya';
      koreksi.idData = item.id;
      aturLokasiKoreksi({ metode: 'fasilitas', lat: item.lat, lon: item.lon, id: item.id, nama: item.nama });
      syncPerubahan();
    }
    openSheet($('contribDialog'));
    siapkanTurnstile('cTurnstile');
  }

  function teksKoreksi() {
    var jenis = $('cJenis').value === 'koreksi' ? T.id('arsip.dataSalah') : T.id('koreksi.usul');
    var nama = $('cNama').value.trim();
    var ket = $('cKet').value.trim();
    var baris = ['[' + jenis + ']', T.id('arsip.nama', { nilai: nama }), T.id('arsip.kategori', { nilai: $('cKategori').value })];
    if ($('cJenis').value === 'koreksi') baris.push(T.id('laporan.yangSalah', { nilai: $('cPerubahan').value }));
    if (koreksi.idData) baris.push(T.id('arsip.id', { nilai: koreksi.idData }));
    baris = baris.concat(barisLokasi(koreksi.lokasi, $('cPatokan').value.trim()));
    if (ket) baris.push(T.id('arsip.keterangan', { nilai: ket }));
    return { judul: '[' + jenis + '] ' + nama, text: baris.join('\n') };
  }

  // ---------- Pengiriman (dipakai kedua form) ----------

  var UI_LAPOR = { tombol: 'lKirim', galat: 'lError', salin: 'lSalin', teks: T('lapor.kirim'), mengirim: false };
  var UI_KOREKSI = { tombol: 'cKirim', galat: 'cError', salin: 'cSalin', teks: T('koreksi.kirim'), mengirim: false };

  function galat(id, pesan, idKolom) {
    $(id).textContent = pesan;
    $(id).hidden = !pesan;
    if (!pesan) {
      $(id).closest('form').querySelectorAll('[aria-invalid]').forEach(function (k) { k.removeAttribute('aria-invalid'); });
      return;
    }
    if (idKolom) {
      $(idKolom).setAttribute('aria-invalid', 'true');
      $(idKolom).focus();
    } else $(id).scrollIntoView({ block: 'nearest' });
  }

  // status: siap | mengirim | gagal
  function tombolKirim(ui, status) {
    var btn = $(ui.tombol);
    ui.mengirim = status === 'mengirim';
    btn.disabled = ui.mengirim;
    btn.classList.toggle('is-loading', ui.mengirim);
    if (ui.mengirim) btn.setAttribute('aria-busy', 'true');
    else btn.removeAttribute('aria-busy');
    btn.textContent = ui.mengirim ? T('kirim.mengirim') : status === 'gagal' ? T('umum.cobaLagi') : ui.teks;
  }

  function kirimForm(ui, payload, buatTeks, berhasil) {
    if (ui.mengirim) return;
    galat(ui.galat, '');
    if (!laporanApiUrl()) {
      closeSheet($(ui.tombol).closest('dialog'));
      bukaSalin(buatTeks());
      return;
    }
    if (turnstileSiteKey() && !state.turnstileToken) {
      galat(ui.galat, T('kirim.keamanan'));
      return;
    }
    payload.turnstileToken = state.turnstileToken || '';
    tombolKirim(ui, 'mengirim');
    kirimKeApi(payload)
      .then(function (hasil) {
        if (hasil.ok && hasil.data && hasil.data.ok) {
          tombolKirim(ui, 'siap');
          $(ui.salin).hidden = true;
          var item = normalisasiLaporan(hasil.data.item);
          tambahLaporan(item);
          berhasil(item);
          return;
        }
        var status = Number(hasil.status || 0);
        var pesan = (hasil.data && hasil.data.error) || '';
        catatMasalah('laporan', 'HTTP ' + status + ' ' + pesan);
        tombolKirim(ui, 'gagal');
        if (status >= 400 && status < 500) {
          galat(ui.galat, pesanServer(hasil.data));
        } else {
          $(ui.salin).hidden = false;
          galat(ui.galat, T('kirim.server'));
        }
      })
      .catch(function (err) {
        catatMasalah('laporan', err);
        tombolKirim(ui, 'gagal');
        $(ui.salin).hidden = false;
        galat(ui.galat, T('kirim.internet'));
      })
      .then(resetTurnstile);
  }

  // Pesan server yang memuat istilah teknis diganti kalimat biasa.
  function pesanServer(data) {
    var pesan = (data && data.error) || '';
    if (data && data.kode === 'turnstile') return T('kirim.keamananBelum');
    if (!pesan || /JSON|Content-Type|Origin|ID data|token|Turnstile|permintaan|Endpoint|Metode/.test(pesan)) {
      return T('kirim.ditolak');
    }
    return T.nilai(pesan);
  }

  function tambahLaporan(item) {
    if (item) {
      state.laporan = [item].concat((state.laporan || []).filter(function (x) { return x.id !== item.id; }));
      state.laporanGagal = false;
      state.overlays.laporan = true;
      $('layerLaporan').checked = true;
      renderLaporanMarkers();
      renderSiagaLaporan();
    }
    muatLaporan();
  }

  function bukaSalin(report) {
    $('contribText').value = report.text;
    configureContribLinks(report);
    openSheet($('salinDialog'));
  }

  function configureContribLinks(report) {
    var gh = $('contribGithub');
    gh.hidden = !CFG.githubRepo;
    if (CFG.githubRepo) {
      gh.href = 'https://github.com/' + CFG.githubRepo + '/issues/new?labels=data&title=' +
        encodeURIComponent(report.judul) + '&body=' + encodeURIComponent(report.text);
    }
    var mail = $('contribMail');
    mail.hidden = !CFG.kontakEmail;
    if (CFG.kontakEmail) {
      mail.href = 'mailto:' + CFG.kontakEmail + '?subject=' + encodeURIComponent(report.judul) + '&body=' + encodeURIComponent(report.text);
    }
    var formUrl = googleFormUrl();
    $('contribFormLink').hidden = !formUrl;
    if (formUrl) $('contribFormLink').href = formUrl;
    $('contribNote').textContent = formUrl
      ? T('salin.belumForm')
      : T('salin.belum');
  }

  function googleFormUrl() {
    var url = String(CFG.googleFormUrl || '').trim();
    return /^https:\/\/(forms\.gle\/|docs\.google\.com\/forms\/)[\w\-\/?=&.%+]+$/.test(url) ? url : '';
  }

  // ---------- Kamera publik resmi (data/kamera.json) ----------

  function isHttpsUrl(value) {
    try {
      return new URL(value).protocol === 'https:';
    } catch (err) {
      return false;
    }
  }

  function youtubeId(url) {
    if (!isHttpsUrl(url)) return null;
    var u = new URL(url);
    var host = u.hostname.replace(/^www\./, '').replace(/^m\./, '');
    var re = /^[A-Za-z0-9_-]{6,20}$/;
    if (host === 'youtu.be') {
      var id = u.pathname.slice(1).split('/')[0];
      return re.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (u.pathname === '/watch') {
        var v = u.searchParams.get('v') || '';
        return re.test(v) ? v : null;
      }
      var m = u.pathname.match(/^\/(?:embed|live|shorts)\/([A-Za-z0-9_-]{6,20})/);
      return m ? m[1] : null;
    }
    return null;
  }

  function addCameraMarker(item, idx) {
    if (typeof item.lat !== 'number' || typeof item.lon !== 'number') return;
    var posKey = item.lat.toFixed(5) + ',' + item.lon.toFixed(5);
    var existing = state.cameraMarkerByPos.get(posKey);
    if (existing) {
      existing.indices.push(idx);
      state.cameraMarkers.set(idx, existing.marker);
      return;
    }
    var el = document.createElement('div');
    el.className = 'marker-camera';
    el.title = item.nama ? item.nama : T('kamera.satu');
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', T('kamera.label', { nama: item.nama || '' }));
    var root = document.createElement('div');
    root.className = 'camera-popup-body';
    var popup = new GL.Popup({
      offset: 16,
      maxWidth: '320px',
      className: 'camera-popup',
      closeOnClick: true,
    }).setDOMContent(root);
    var marker = new GL.Marker({ element: el, anchor: 'center' })
      .setLngLat([item.lon, item.lat])
      .setPopup(popup)
      .addTo(map);
    pantauPopup(popup, el);
    var group = {
      marker: marker,
      el: el,
      popup: popup,
      root: root,
      indices: [idx],
      key: posKey,
      lon: item.lon,
      lat: item.lat,
      selectedIdx: idx,
    };
    popup.on('open', function () {
      if (activeCameraPopupGroup && activeCameraPopupGroup !== group) {
        var prev = activeCameraPopupGroup;
        activeCameraPopupGroup = null;
        try {
          prev.popup.remove();
        } catch (err) {}
      }
      activeCameraPopupGroup = group;
      hideCameraPreviewCards();
      stopAllCameraPlayers();
      renderCameraPopup(group);
    });
    popup.on('close', function () {
      if (activeCameraPopupGroup === group) activeCameraPopupGroup = null;
      stopAllCameraPlayers();
      root.textContent = '';
      scheduleCameraPreviewRefresh();
    });
    state.cameraMarkers.set(idx, marker);
    state.cameraMarkerByPos.set(posKey, group);
    state.cameraMarkerEls.push(el);
    applyCameraVisibility();
  }

  function cameraPlayLabel(item) {
    if (item.jenis === 'gambar') return T('kamera.gambar');
    if (item.jenis === 'snapshot') return T('kamera.gambar');
    return T('kamera.tonton');
  }

  function isPlayableCamera(item) {
    return ['youtube', 'gambar', 'snapshot', 'mjpeg', 'hls'].indexOf(item.jenis) !== -1;
  }

  function stopCameraPlayer(idx) {
    var stop = cameraPlayers.get(idx);
    if (!stop) {
      cameraPlayers.delete(idx);
      return;
    }
    try {
      stop();
    } catch (err) {
      cameraPlayers.delete(idx);
    }
  }

  function stopAllCameraPlayers() {
    cameraPlayers.forEach(function (stop, idx) {
      stopCameraPlayer(idx);
    });
    cameraPlayers.clear();
  }

  function loadHlsLib() {
    if (window.Hls) return Promise.resolve(window.Hls);
    if (hlsPromise) return hlsPromise;
    hlsPromise = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = 'vendor/hls/hls.light.min.js';
      script.async = true;
      script.onload = function () {
        if (window.Hls) {
          resolve(window.Hls);
        } else {
          hlsPromise = null;
          reject(new Error(T('kamera.pemutar')));
        }
      };
      script.onerror = function () {
        hlsPromise = null;
        reject(new Error(T('kamera.pemutarInternet')));
      };
      document.head.appendChild(script);
    });
    return hlsPromise;
  }

  function cameraMessage(stage, text, isError) {
    var p = stage.querySelector('.camera-status');
    if (!p) {
      p = document.createElement('p');
      p.className = 'camera-status';
      stage.appendChild(p);
    }
    p.textContent = text;
    p.setAttribute('role', isError ? 'alert' : 'status');
    p.classList.toggle('is-error', !!isError);
    return p;
  }

  function playCamera(item, idx, stage, btn) {
    var url = item.url || '';
    var stopped = false;
    var cleanup = null;
    stage.hidden = false;
    stage.textContent = '';

    function fail(text) {
      if (!stopped) cameraMessage(stage, text, true);
    }

    function failAndReset(text) {
      if (stopped) return;
      fail(text);
      if (btn) btn.textContent = cameraPlayLabel(item);
      stop();
    }

    function stop() {
      if (stopped) return;
      stopped = true;
      if (cleanup) {
        try {
          cleanup();
        } catch (err) {}
        cleanup = null;
      }
      cameraPlayers.delete(idx);
    }

    if (item.jenis === 'youtube') {
      var vid = youtubeId(url);
      if (!vid) {
        fail(T('kamera.alamatSalah'));
        return;
      }
      var ifr = document.createElement('iframe');
      ifr.className = 'camera-embed';
      ifr.src = 'https://www.youtube-nocookie.com/embed/' + vid + '?rel=0';
      ifr.loading = 'lazy';
      ifr.allowFullscreen = true;
      ifr.referrerPolicy = 'no-referrer';
      ifr.title = item.nama || T('kamera.satu');
      stage.appendChild(ifr);
      cleanup = function () {
        ifr.src = 'about:blank';
      };
      cameraPlayers.set(idx, stop);
      return;
    }

    if (item.jenis === 'gambar') {
      if (!isHttpsUrl(url)) {
        fail(T('kamera.alamatSalah'));
        return;
      }
      var img = document.createElement('img');
      img.className = 'camera-embed';
      img.src = url;
      img.alt = item.nama || T('kamera.satu');
      img.referrerPolicy = 'no-referrer';
      img.onerror = function () {
        failAndReset(T('kamera.gambarGagal'));
      };
      stage.appendChild(img);
      cleanup = function () {
        img.onerror = null;
        img.removeAttribute('src');
      };
      cameraPlayers.set(idx, stop);
      return;
    }

    if (item.jenis === 'snapshot') {
      if (!isHttpsUrl(url)) {
        fail(T('kamera.alamatSalah'));
        return;
      }
      var snap = document.createElement('img');
      snap.className = 'camera-embed';
      snap.alt = item.nama || T('kamera.satu');
      snap.referrerPolicy = 'no-referrer';
      var snapStatus = cameraMessage(stage, T('kamera.memuatTerbaru'), false);
      stage.appendChild(snap);
      var refreshSnap = function () {
        snap.src = url + (url.indexOf('?') === -1 ? '?' : '&') + 't=' + Date.now();
      };
      snap.onload = function () {
        if (!stopped && snapStatus && snapStatus.parentNode) snapStatus.parentNode.removeChild(snapStatus);
      };
      snap.onerror = function () {
        fail(T('kamera.gambarGagal'));
      };
      refreshSnap();
      var snapTimer = setInterval(function () {
        if (!stopped) refreshSnap();
      }, 5000);
      cleanup = function () {
        clearInterval(snapTimer);
        snap.onload = null;
        snap.onerror = null;
        snap.removeAttribute('src');
      };
      cameraPlayers.set(idx, stop);
      return;
    }

    if (item.jenis === 'mjpeg') {
      if (!isHttpsUrl(url)) {
        fail(T('kamera.alamatSalah'));
        return;
      }
      var mjpeg = document.createElement('img');
      mjpeg.className = 'camera-embed';
      mjpeg.alt = item.nama || T('kamera.satu');
      mjpeg.referrerPolicy = 'no-referrer';
      cameraMessage(stage, T('kamera.memuatSiaran'), false);
      mjpeg.onerror = function () {
        failAndReset(T('kamera.siaranGagal'));
      };
      mjpeg.src = url;
      stage.appendChild(mjpeg);
      var mjpegTimer = setTimeout(function () {
        if (stopped) return;
        var status = stage.querySelector('.camera-status');
        if (status && !status.classList.contains('is-error')) status.parentNode.removeChild(status);
      }, 2500);
      cleanup = function () {
        clearTimeout(mjpegTimer);
        mjpeg.onerror = null;
        mjpeg.removeAttribute('src');
      };
      cameraPlayers.set(idx, stop);
      return;
    }

    if (item.jenis === 'hls') {
      if (!isHttpsUrl(url)) {
        fail(T('kamera.alamatSalah'));
        return;
      }
      var video = document.createElement('video');
      video.className = 'camera-embed';
      video.controls = true;
      video.muted = true;
      video.playsInline = true;
      video.setAttribute('playsinline', '');
      video.preload = 'metadata';
      stage.appendChild(video);
      var hlsStatus = cameraMessage(stage, T('kamera.memuatSiaran'), false);
      var hls = null;
      var netRetry = 0;
      var mediaRetry = 0;
      var safePlay = function () {
        try {
          var played = video.play();
          if (played && typeof played.catch === 'function') played.catch(function () {});
        } catch (err) {}
      };
      var showFail = function (text) {
        if (stopped) return;
        fail(text);
        if (btn) btn.textContent = cameraPlayLabel(item);
        stop();
      };
      var onVideoError = function () {
        showFail(T('kamera.siaranGagal'));
      };
      cleanup = function () {
        if (hls) {
          try {
            hls.destroy();
          } catch (err) {}
          hls = null;
        }
        video.removeEventListener('error', onVideoError);
        try {
          video.pause();
        } catch (err) {}
        video.removeAttribute('src');
        try {
          video.load();
        } catch (err) {}
      };
      cameraPlayers.set(idx, stop);
      loadHlsLib()
        .then(function (Hls) {
          if (stopped) return;
          if (Hls && typeof Hls.isSupported === 'function' && Hls.isSupported()) {
            hls = new Hls({ enableWorker: true });
            hls.on(Hls.Events.MANIFEST_PARSED, function () {
              if (stopped) return;
              if (hlsStatus && hlsStatus.parentNode) hlsStatus.parentNode.removeChild(hlsStatus);
              safePlay();
            });
            hls.on(Hls.Events.ERROR, function (ev, data) {
              if (stopped || !data || !data.fatal) return;
              if (data.type === Hls.ErrorTypes.NETWORK_ERROR && netRetry < 1) {
                netRetry++;
                hls.startLoad();
                return;
              }
              if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetry < 1) {
                mediaRetry++;
                hls.recoverMediaError();
                return;
              }
              showFail(
                T('kamera.siaranGagal')
              );
            });
            hls.attachMedia(video);
            hls.loadSource(url);
          } else if (video.canPlayType && video.canPlayType('application/vnd.apple.mpegurl')) {
            video.addEventListener('error', onVideoError);
            video.addEventListener('loadedmetadata', function () {
              if (hlsStatus && hlsStatus.parentNode) hlsStatus.parentNode.removeChild(hlsStatus);
              safePlay();
            });
            video.src = url;
          } else {
            showFail(T('kamera.browser'));
          }
        })
        .catch(function (err) {
          if (stopped) return;
          showFail(err.message);
        });
      return;
    }

    fail(T('kamera.alamatSalah'));
  }

  function toggleCameraPlayer(item, idx, stage, btn) {
    var label = cameraPlayLabel(item);
    if (cameraPlayers.has(idx)) {
      stopCameraPlayer(idx);
      stage.hidden = true;
      stage.textContent = '';
      btn.textContent = label;
      return;
    }
    playCamera(item, idx, stage, btn);
    if (cameraPlayers.has(idx)) btn.textContent = T('kamera.hentikan');
  }

  // ---------- Kartu pratinjau CCTV di peta (ukuran piksel tetap) ----------
  // Posisi kartu dihitung dari map.project tiap event move; ukuran kartu
  // sepenuhnya diatur CSS piksel sehingga tidak ikut skala zoom.

  function cameraCardMetrics() {
    var small = (window.innerWidth || 1024) < 640;
    var w = small ? 132 : 164;
    var imgH = Math.round((w * 9) / 16);
    var labelH = 20;
    var gap = 20;
    return {
      w: w,
      imgH: imgH,
      labelH: labelH,
      gap: gap,
      totalH: imgH + labelH + gap,
      maxCards: small ? 4 : 6,
      maxLive: small ? 2 : 3,
    };
  }

  function cameraMapSize() {
    var container = map.getContainer ? map.getContainer() : $('map');
    var w = (container && container.clientWidth) || 0;
    var h = (container && container.clientHeight) || 0;
    if (!w) w = window.innerWidth || 360;
    if (!h) h = Math.round((window.innerHeight || 640) * 0.5) || 300;
    return { w: w, h: h };
  }

  function ensureCameraOverlay() {
    if (cameraOverlay) return cameraOverlay;
    var container = map.getContainer ? map.getContainer() : $('map');
    if (!container) return null;
    var el = document.createElement('div');
    el.className = 'camera-overlay';
    el.hidden = true;
    var canvasContainer = container.querySelector('.maplibregl-canvas-container');
    if (canvasContainer && canvasContainer.parentNode === container) {
      container.insertBefore(el, canvasContainer.nextSibling);
    } else {
      container.appendChild(el);
    }
    cameraOverlay = el;
    return el;
  }

  function cameraMapProject(lon, lat) {
    try {
      var p = map.project([lon, lat]);
      if (p && isFinite(p.x) && isFinite(p.y)) return p;
    } catch (err) {
      // abaikan
    }
    return null;
  }

  function placeCameraCard(point, size, m) {
    var edge = 8;
    var topMargin = 8;
    var rawX = point.x - m.w / 2;
    var aboveY = point.y - m.totalH;
    var canAbove = aboveY >= topMargin;
    var canBelow = point.y + m.totalH <= size.h - edge;
    var flipped = !canAbove && (canBelow || point.y < size.h / 2);
    var rawY = flipped ? point.y + m.gap : aboveY;
    var maxX = Math.max(edge, size.w - m.w - edge);
    var maxY = Math.max(topMargin, size.h - (m.imgH + m.labelH) - edge);
    var x = Math.min(Math.max(rawX, edge), maxX);
    var y = Math.min(Math.max(rawY, 0), maxY);
    return { x: x, y: y, flipped: flipped };
  }

  function applyCameraCardSizes(entry, m) {
    if (!entry || !entry.el) return;
    entry.el.style.width = m.w + 'px';
    entry.el.style.setProperty('--cam-card-img-h', m.imgH + 'px');
    entry.el.style.setProperty('--cam-card-gap', m.gap + 'px');
    if (entry.media) entry.media.style.height = m.imgH + 'px';
  }

  function updateCameraCardPositions() {
    if (!cameraOverlay || cameraOverlay.hidden || !cameraPreviewCards.length) return;
    if (state.overlays.kamera === false || activeCameraPopupGroup) return;
    var size = cameraMapSize();
    var m = cameraCardMetrics();
    cameraPreviewCards.forEach(function (entry) {
      var p = cameraMapProject(entry.lon, entry.lat);
      if (!p) return;
      var box = placeCameraCard(p, size, m);
      applyCameraCardSizes(entry, m);
      entry.el.style.transform =
        'translate3d(' + Math.round(box.x) + 'px, ' + Math.round(box.y) + 'px, 0)';
      entry.el.dataset.flip = box.flipped ? 'below' : 'above';
      entry.el.style.setProperty('--stem-x', Math.round(p.x - box.x) + 'px');
    });
  }

  function scheduleCameraPreviewRefresh() {
    if (cameraPreviewRefreshTimer) clearTimeout(cameraPreviewRefreshTimer);
    cameraPreviewRefreshTimer = setTimeout(function () {
      cameraPreviewRefreshTimer = null;
      refreshCameraPreviewCards();
    }, 0);
  }

  function stopCameraPreviewMedia(entry) {
    if (entry.stopMedia) {
      var stop = entry.stopMedia;
      entry.stopMedia = null;
      try {
        stop();
      } catch (err) {
        // abaikan
      }
    }
    if (entry.mediaEl && entry.mediaEl.parentNode) {
      entry.mediaEl.parentNode.removeChild(entry.mediaEl);
    }
    entry.mediaEl = null;
    entry.mode = null;
  }

  function hideCameraPreviewCards() {
    if (cameraPreviewRefreshTimer) {
      clearTimeout(cameraPreviewRefreshTimer);
      cameraPreviewRefreshTimer = null;
    }
    cameraPreviewCards.forEach(function (entry) {
      stopCameraPreviewMedia(entry);
      if (entry.el && entry.el.parentNode) entry.el.parentNode.removeChild(entry.el);
    });
    cameraPreviewCards = [];
    if (cameraOverlay) {
      cameraOverlay.textContent = '';
      cameraOverlay.hidden = true;
    }
  }

  function setCameraCardState(entry, state, text) {
    if (!entry || !entry.media) return;
    entry.media.classList.toggle('is-ready', state === 'ready');
    entry.media.classList.toggle('is-offline', state === 'offline');
    if (entry.ph) entry.ph.textContent = text || '';
    if (entry.badgeTextEl) {
      entry.badgeTextEl.textContent = state === 'offline' ? T('kamera.tandaMati') : entry.badgeText;
    }
  }

  function startCameraLightPreview(entry) {
    var item = entry.item;
    var url = item.url || '';
    stopCameraPreviewMedia(entry);
    entry.badgeText = T('kamera.tandaGambar');
    if (!isHttpsUrl(url) || (item.jenis !== 'snapshot' && item.jenis !== 'gambar')) {
      entry.mode = 'placeholder';
      setCameraCardState(entry, 'idle', T('kamera.takTersedia'));
      return;
    }
    entry.mode = 'light';
    var img = document.createElement('img');
    img.className = 'camera-card-img';
    img.alt = item.nama || T('kamera.satu');
    img.referrerPolicy = 'no-referrer';
    img.draggable = false;
    entry.media.appendChild(img);
    entry.mediaEl = img;
    setCameraCardState(entry, 'loading', T('kamera.memuatGambar'));
    var stopped = false;
    var timer = null;
    var load = function () {
      img.src = url + (url.indexOf('?') === -1 ? '?' : '&') + 't=' + Date.now();
    };
    img.onload = function () {
      if (stopped) return;
      setCameraCardState(entry, 'ready', '');
    };
    img.onerror = function () {
      if (stopped) return;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      setCameraCardState(entry, 'offline', T('kamera.gambarTak'));
    };
    load();
    if (item.jenis === 'snapshot') {
      timer = setInterval(function () {
        if (!stopped) load();
      }, 5000);
    }
    entry.stopMedia = function () {
      stopped = true;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      img.onload = null;
      img.onerror = null;
      img.removeAttribute('src');
      if (img.parentNode) img.parentNode.removeChild(img);
      if (entry.mediaEl === img) entry.mediaEl = null;
    };
  }

  function startCameraLivePreview(entry) {
    var item = entry.item;
    var url = item.url || '';
    stopCameraPreviewMedia(entry);
    entry.badgeText = T('kamera.tandaLangsung');
    if (!isHttpsUrl(url)) {
      entry.mode = 'placeholder';
      setCameraCardState(entry, 'idle', T('kamera.takTersedia'));
      return;
    }
    entry.mode = 'live';
    if (item.jenis === 'mjpeg') {
      var img = document.createElement('img');
      img.className = 'camera-card-img';
      img.alt = item.nama || T('kamera.satu');
      img.referrerPolicy = 'no-referrer';
      img.draggable = false;
      entry.media.appendChild(img);
      entry.mediaEl = img;
      setCameraCardState(entry, 'loading', T('kamera.menghubungkan'));
      var stopped = false;
      var settleTimer = setTimeout(function () {
        if (!stopped) setCameraCardState(entry, 'ready', '');
      }, 2500);
      img.onload = function () {
        if (stopped) return;
        clearTimeout(settleTimer);
        setCameraCardState(entry, 'ready', '');
      };
      img.onerror = function () {
        if (stopped) return;
        clearTimeout(settleTimer);
        setCameraCardState(entry, 'offline', T('kamera.siaranTak'));
      };
      img.src = url;
      entry.stopMedia = function () {
        stopped = true;
        clearTimeout(settleTimer);
        img.onload = null;
        img.onerror = null;
        img.removeAttribute('src');
        if (img.parentNode) img.parentNode.removeChild(img);
        if (entry.mediaEl === img) entry.mediaEl = null;
      };
      return;
    }
    var video = document.createElement('video');
    video.className = 'camera-card-video';
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.autoplay = true;
    video.preload = 'auto';
    entry.media.appendChild(video);
    entry.mediaEl = video;
    setCameraCardState(entry, 'loading', T('kamera.menghubungkan'));
    var stopped2 = false;
    var hls = null;
    var safePlay = function () {
      try {
        var played = video.play();
        if (played && typeof played.catch === 'function') played.catch(function () {});
      } catch (err) {
        // abaikan
      }
    };
    var onReady = function () {
      if (stopped2) return;
      setCameraCardState(entry, 'ready', '');
      safePlay();
    };
    var onFail = function () {
      if (stopped2) return;
      setCameraCardState(entry, 'offline', T('kamera.siaranTak'));
      if (hls) {
        try {
          hls.destroy();
        } catch (err) {}
        hls = null;
      }
      try {
        video.pause();
      } catch (err) {}
    };
    var onVideoError = function () {
      onFail();
    };
    loadHlsLib()
      .then(function (Hls) {
        if (stopped2) return;
        if (Hls && typeof Hls.isSupported === 'function' && Hls.isSupported()) {
          hls = new Hls({ enableWorker: true, maxBufferLength: 6 });
          hls.on(Hls.Events.MANIFEST_PARSED, onReady);
          hls.on(Hls.Events.ERROR, function (ev, data) {
            if (stopped2 || !data || !data.fatal) return;
            onFail();
          });
          hls.attachMedia(video);
          hls.loadSource(url);
        } else if (video.canPlayType && video.canPlayType('application/vnd.apple.mpegurl')) {
          video.addEventListener('loadedmetadata', onReady);
          video.addEventListener('error', onVideoError);
          video.src = url;
          safePlay();
        } else {
          onFail();
        }
      })
      .catch(function () {
        onFail();
      });
    entry.stopMedia = function () {
      stopped2 = true;
      if (hls) {
        try {
          hls.destroy();
        } catch (err) {}
        hls = null;
      }
      video.removeEventListener('loadedmetadata', onReady);
      video.removeEventListener('error', onVideoError);
      try {
        video.pause();
      } catch (err) {}
      video.removeAttribute('src');
      try {
        video.load();
      } catch (err) {}
      if (video.parentNode) video.parentNode.removeChild(video);
      if (entry.mediaEl === video) entry.mediaEl = null;
    };
  }

  function setCameraCardPlaceholder(entry, text, badgeText) {
    stopCameraPreviewMedia(entry);
    entry.mode = 'placeholder';
    entry.badgeText = badgeText || 'CCTV';
    setCameraCardState(entry, 'idle', text);
  }

  function buildCameraCardEntry(candidate, m) {
    var group = candidate.group;
    var items = (state.cameras && state.cameras.items) || [];
    var idx = group.indices[0];
    if (typeof group.selectedIdx === 'number' && group.indices.indexOf(group.selectedIdx) !== -1) {
      idx = group.selectedIdx;
    }
    var item = items[idx];
    if (!item) return null;
    var entry = {
      key: candidate.key,
      group: group,
      idx: idx,
      item: item,
      lon: candidate.lon,
      lat: candidate.lat,
      badgeText: 'CCTV',
      mode: null,
      stopMedia: null,
      mediaEl: null,
    };
    createCameraCard(entry, m);
    return entry;
  }

  function createCameraCard(entry, m) {
    var el = document.createElement('div');
    el.className = 'camera-card';
    el.setAttribute('role', 'button');
    el.tabIndex = 0;
    el.dataset.key = entry.key;
    var name = entry.item.nama || T('kamera.satu');
    el.title = name;
    el.setAttribute('aria-label', T('kamera.label', { nama: name }));

    var media = document.createElement('div');
    media.className = 'camera-card-media';

    var ph = document.createElement('div');
    ph.className = 'camera-card-placeholder';
    var phText = document.createElement('span');
    phText.className = 'camera-card-placeholder-text';
    ph.appendChild(phText);
    media.appendChild(ph);

    var badge = document.createElement('span');
    badge.className = 'camera-card-badge';
    var badgeDot = document.createElement('i');
    badgeDot.className = 'camera-card-dot';
    badge.appendChild(badgeDot);
    var badgeText = document.createElement('span');
    badgeText.className = 'camera-card-badge-text';
    badgeText.textContent = entry.badgeText;
    badge.appendChild(badgeText);
    media.appendChild(badge);

    var openTag = document.createElement('span');
    openTag.className = 'camera-card-open';
    openTag.textContent = T('kamera.buka');
    media.appendChild(openTag);

    var label = document.createElement('div');
    label.className = 'camera-card-label';
    var labelDot = document.createElement('i');
    labelDot.className = 'camera-card-dot';
    label.appendChild(labelDot);
    var labelText = document.createElement('span');
    labelText.className = 'camera-card-name';
    labelText.textContent = name;
    label.appendChild(labelText);
    if (entry.group.indices.length > 1) {
      var countEl = document.createElement('span');
      countEl.className = 'camera-card-count';
      countEl.textContent = '+' + (entry.group.indices.length - 1);
      label.appendChild(countEl);
    }

    var stemDown = document.createElement('span');
    stemDown.className = 'camera-card-stem camera-card-stem-down';
    var stemUp = document.createElement('span');
    stemUp.className = 'camera-card-stem camera-card-stem-up';

    el.appendChild(media);
    el.appendChild(label);
    el.appendChild(stemDown);
    el.appendChild(stemUp);

    entry.el = el;
    entry.media = media;
    entry.ph = phText;
    entry.badgeTextEl = badgeText;
    applyCameraCardSizes(entry, m);

    var open = function () {
      if (!entry.group) return;
      var popup = entry.group.popup;
      if (popup && popup.isOpen()) return;
      stopCameraPreviewMedia(entry);
      entry.group.marker.togglePopup();
    };
    el.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      open();
    });
    el.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        ev.stopPropagation();
        open();
      }
    });
  }

  function collectCameraPreviewCandidates(size, m) {
    var items = (state.cameras && state.cameras.items) || [];
    if (!items.length) return [];
    if (pemilih || modePeta !== '3d' || map.getZoom() < CAMERA_PREVIEW_ZOOM_MIN) return [];
    if (state.overlays.kamera === false || activeCameraPopupGroup) return [];
    var cx = size.w / 2;
    var cy = size.h / 2;
    var margin = 40;
    var list = [];
    state.cameraMarkerByPos.forEach(function (group, key) {
      if (typeof group.lat !== 'number' || typeof group.lon !== 'number') return;
      var p = cameraMapProject(group.lon, group.lat);
      if (!p) return;
      if (p.x < -margin || p.x > size.w + margin || p.y < -margin || p.y > size.h + margin) return;
      var dx = p.x - cx;
      var dy = p.y - cy;
      list.push({
        key: key,
        group: group,
        lon: group.lon,
        lat: group.lat,
        point: p,
        d: dx * dx + dy * dy,
      });
    });
    list.sort(function (a, b) {
      return a.d - b.d;
    });
    var chosen = [];
    for (var i = 0; i < list.length && chosen.length < m.maxCards; i++) {
      var c = list[i];
      c.box = placeCameraCard(c.point, size, m);
      var clash = false;
      for (var j = 0; j < chosen.length; j++) {
        var b = chosen[j].box;
        if (Math.abs(c.box.x - b.x) < m.w + 8 && Math.abs(c.box.y - b.y) < m.totalH + 8) {
          clash = true;
          break;
        }
      }
      if (!clash) chosen.push(c);
    }
    return chosen;
  }

  function refreshCameraPreviewCards() {
    cameraPreviewRefreshTimer = null;
    var overlay = ensureCameraOverlay();
    if (!overlay) return;
    var items = (state.cameras && state.cameras.items) || [];
    if (!items.length || state.overlays.kamera === false || activeCameraPopupGroup) {
      hideCameraPreviewCards();
      return;
    }
    var size = cameraMapSize();
    var m = cameraCardMetrics();
    var chosen = collectCameraPreviewCandidates(size, m);
    if (!chosen.length) {
      hideCameraPreviewCards();
      return;
    }
    var same =
      chosen.length === cameraPreviewCards.length &&
      chosen.every(function (c, i) {
        return cameraPreviewCards[i] && cameraPreviewCards[i].key === c.key;
      });
    if (same) {
      overlay.hidden = false;
      updateCameraCardPositions();
      return;
    }
    var oldByKey = new Map();
    cameraPreviewCards.forEach(function (entry) {
      oldByKey.set(entry.key, entry);
    });
    var chosenKeys = new Set(
      chosen.map(function (c) {
        return c.key;
      })
    );
    cameraPreviewCards.forEach(function (entry) {
      if (!chosenKeys.has(entry.key)) {
        stopCameraPreviewMedia(entry);
        if (entry.el && entry.el.parentNode) entry.el.parentNode.removeChild(entry.el);
      }
    });
    var nextCards = [];
    chosen.forEach(function (c) {
      var entry = oldByKey.get(c.key);
      if (entry) {
        entry.group = c.group;
        entry.lon = c.lon;
        entry.lat = c.lat;
      } else {
        entry = buildCameraCardEntry(c, m);
        if (entry) overlay.appendChild(entry.el);
      }
      if (entry) nextCards.push(entry);
    });
    var liveCount = 0;
    nextCards.forEach(function (entry) {
      var jenis = entry.item.jenis;
      if (jenis === 'snapshot' || jenis === 'gambar') {
        if (entry.mode !== 'light') startCameraLightPreview(entry);
      } else if (jenis === 'hls' || jenis === 'mjpeg') {
        if (liveCount < m.maxLive) {
          liveCount++;
          if (entry.mode !== 'live') startCameraLivePreview(entry);
        } else if (entry.mode !== 'placeholder') {
          setCameraCardPlaceholder(entry, T('kamera.tonton'), 'CCTV');
        }
      } else if (jenis === 'youtube') {
        if (entry.mode !== 'placeholder') setCameraCardPlaceholder(entry, T('kamera.bukaSiaran'), T('kamera.tandaVideo'));
      } else if (entry.mode !== 'placeholder') {
        setCameraCardPlaceholder(entry, T('kamera.bukaHalaman'), 'CCTV');
      }
    });
    cameraPreviewCards = nextCards;
    overlay.hidden = false;
    updateCameraCardPositions();
  }

  map.on('move', updateCameraCardPositions);
  map.on('moveend', function () {
    refreshCameraPreviewCards();
  });
  map.on('zoomend', function () {
    refreshCameraPreviewCards();
    applyAdminVisibility();
  });
  map.on('idle', function () {
    refreshCameraPreviewCards();
  });
  window.addEventListener('resize', function () {
    scheduleCameraPreviewRefresh();
  });

  function renderCameraPopup(group) {
    var root = group.root;
    root.textContent = '';
    var items = (state.cameras && state.cameras.items) || [];
    var entries = [];
    group.indices.forEach(function (idx) {
      var item = items[idx];
      if (item) entries.push({ idx: idx, item: item });
    });
    if (!entries.length) {
      var empty = document.createElement('p');
      empty.className = 'camera-popup-meta';
      empty.textContent = T('kamera.dataKosong');
      root.appendChild(empty);
      return;
    }
    var selected = entries[0];
    if (typeof group.selectedIdx === 'number') {
      entries.forEach(function (entry) {
        if (entry.idx === group.selectedIdx) selected = entry;
      });
    }
    var title = document.createElement('h3');
    title.className = 'camera-popup-title';
    root.appendChild(title);
    var meta = document.createElement('p');
    meta.className = 'camera-popup-meta';
    root.appendChild(meta);
    var tabs = null;
    var tabButtons = [];
    if (entries.length > 1) {
      var label = document.createElement('p');
      label.className = 'camera-popup-meta';
      label.textContent = T('kamera.diTitik', { n: entries.length });
      root.appendChild(label);
      tabs = document.createElement('div');
      tabs.className = 'camera-popup-tabs';
      tabs.setAttribute('role', 'group');
      tabs.setAttribute('aria-label', T('kamera.pilihTitik'));
      entries.forEach(function (entry) {
        var tab = document.createElement('button');
        tab.type = 'button';
        tab.textContent = entry.item.nama || T('kamera.nama');
        tab.addEventListener('click', function () {
          select(entry);
        });
        tabButtons.push({ entry: entry, button: tab });
        tabs.appendChild(tab);
      });
      root.appendChild(tabs);
    }
    var stage = document.createElement('div');
    stage.className = 'camera-stage camera-popup-stage';
    stage.hidden = true;
    root.appendChild(stage);
    var link = document.createElement('a');
    link.className = 'camera-popup-link';
    link.target = '_blank';
    link.rel = 'noopener';
    root.appendChild(link);

    function select(entry) {
      stopAllCameraPlayers();
      group.selectedIdx = entry.idx;
      title.textContent = entry.item.nama || T('kamera.satu');
      meta.textContent =
        (entry.item.area ? entry.item.area : '') +
        (entry.item.pengelola ? (entry.item.area ? ', ' : '') + entry.item.pengelola : '');
      tabButtons.forEach(function (pair) {
        var active = pair.entry.idx === entry.idx;
        pair.button.classList.toggle('active', active);
        pair.button.setAttribute('aria-pressed', String(active));
      });
      var pageUrl =
        entry.item.halaman && isHttpsUrl(entry.item.halaman)
          ? entry.item.halaman
          : entry.item.jenis === 'tautan' && isHttpsUrl(entry.item.url || '')
            ? entry.item.url
            : null;
      if (pageUrl) {
        link.href = pageUrl;
        link.textContent = T('kamera.halamanResmi');
        link.hidden = false;
      } else {
        link.removeAttribute('href');
        link.hidden = true;
      }
      if (isPlayableCamera(entry.item)) {
        stage.hidden = false;
        playCamera(entry.item, entry.idx, stage, null);
      } else {
        stage.hidden = false;
        stage.textContent = '';
        cameraMessage(stage, T('kamera.hanyaResmi'), false);
      }
    }

    select(selected);
  }

  function renderCameraChips(items) {
    var box = $('cameraChips');
    if (!box) return;
    box.textContent = '';
    var counts = {};
    items.forEach(function (item) {
      var area = item.area || T('kategori.lainnya');
      counts[area] = (counts[area] || 0) + 1;
    });
    if (cameraArea !== 'semua' && !counts[cameraArea]) cameraArea = 'semua';
    var areas = Object.keys(counts);
    var list = [{ id: 'semua', label: T('kamera.semua'), count: items.length }].concat(
      areas.map(function (area) {
        return { id: area, label: area, count: counts[area] };
      })
    );
    list.forEach(function (entry) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip' + (cameraArea === entry.id ? ' active' : '');
      chip.textContent = entry.label + ' (' + entry.count + ')';
      chip.setAttribute('aria-pressed', String(cameraArea === entry.id));
      chip.addEventListener('click', function () {
        cameraArea = entry.id;
        renderCameras();
      });
      box.appendChild(chip);
    });
  }

  function openCameraDialog() {
    hideCameraPreviewCards();
    renderCameras();
    openSheet($('cameraDialog'));
  }

  function closeCameraDialog() {
    stopAllCameraPlayers();
    $('cameraList').textContent = '';
    closeSheet($('cameraDialog'));
  }

  function renderCameras() {
    stopAllCameraPlayers();
    var list = $('cameraList');
    list.textContent = '';
    var items = (state.cameras && state.cameras.items) || [];
    renderCameraChips(items);
    var info = $('cameraInfo');
    if (!items.length) {
      if (info) info.textContent = '';
      var p = document.createElement('p');
      p.className = 'hint';
      p.textContent =
        T('kamera.kosong');
      list.appendChild(p);
      return;
    }
    if (info) {
      info.textContent =
        T('kamera.petunjuk');
    }
    var filtered = [];
    items.forEach(function (item, idx) {
      if (cameraArea === 'semua' || (item.area || T('kategori.lainnya')) === cameraArea) {
        filtered.push({ item: item, idx: idx });
      }
    });

    filtered.forEach(function (entry) {
      var item = entry.item;
      var idx = entry.idx;
      var card = document.createElement('div');
      card.className = 'camera-item';

      var title = document.createElement('h3');
      title.textContent = item.nama || T('kamera.satu');
      card.appendChild(title);

      var meta = document.createElement('p');
      meta.textContent =
        (item.area ? item.area : '') +
        (item.pengelola ? (item.area ? '. ' : '') + T('kamera.pengelola', { nama: item.pengelola }) : '');
      if (meta.textContent) card.appendChild(meta);

      if (item.izin) {
        var izin = document.createElement('p');
        izin.className = 'camera-source';
        izin.textContent = T.nilai(item.izin);
        card.appendChild(izin);
      }
      if (item.catatan) {
        var note = document.createElement('p');
        note.className = 'camera-note';
        note.textContent = T.nilai(item.catatan);
        card.appendChild(note);
      }

      var stage = document.createElement('div');
      stage.className = 'camera-stage';
      stage.hidden = true;
      card.appendChild(stage);

      var actions = document.createElement('div');
      actions.className = 'actions';

      if (isPlayableCamera(item)) {
        var btnPlay = document.createElement('button');
        btnPlay.type = 'button';
        btnPlay.className = 'primary';
        btnPlay.textContent = cameraPlayLabel(item);
        btnPlay.addEventListener('click', function () {
          toggleCameraPlayer(item, idx, stage, btnPlay);
        });
        actions.appendChild(btnPlay);
      }

      if (typeof item.lat === 'number' && typeof item.lon === 'number') {
        var btnMap2 = document.createElement('button');
        btnMap2.type = 'button';
        btnMap2.className = 'perlu-peta';
        btnMap2.textContent = T('kamera.lihatPeta');
        btnMap2.addEventListener('click', function () {
          stopAllCameraPlayers();
          $('cameraList').textContent = '';
          closeSheet($('cameraDialog'), true);
          gulirKePeta();
          map.flyTo({
            center: [item.lon, item.lat],
            zoom: 17,
            pitch: state.is3D ? 60 : 0,
            bearing: state.is3D ? -20 : 0,
            speed: 0.8,
            essential: true,
          });
          var marker = state.cameraMarkers.get(idx);
          if (marker && marker.getPopup() && !marker.getPopup().isOpen()) marker.togglePopup();
        });
        actions.appendChild(btnMap2);
      }

      var pageUrl = item.halaman && isHttpsUrl(item.halaman) ? item.halaman : null;
      if (!pageUrl && item.jenis === 'tautan' && isHttpsUrl(item.url || '')) pageUrl = item.url;
      if (pageUrl) {
        var link = document.createElement('a');
        link.href = pageUrl;
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = T('kamera.halamanResmi');
        actions.appendChild(link);
      }

      if (actions.childNodes.length) card.appendChild(actions);
      list.appendChild(card);
    });
  }

  // ---------- Siaga: peta risiko dasar statis (Fase 1) ----------
  // Data statis dari data/risiko.json (dibangun skrip/buat-risiko.mjs):
  // profil risiko InaRISK BNPB + titik pantau/fasilitas darurat OpenStreetMap.
  // Bukan kondisi terkini, bukan peringatan dini, bukan pengganti layanan darurat.
  var RISIKO_JENIS = {
    banjir: { ikon: 'M12 2c3 3.8 4.5 5.8 4.5 8.2a4.5 4.5 0 0 1-9 0C7.5 7.8 9 5.8 12 2zM3 20c2 0 2-1.5 4.5-1.5S10 20 12 20s2-1.5 4.5-1.5S19 20 21 20', kelas: 'banjir', label: T('risiko.banjir'), peringatan: T('risiko.banjirPeringatan') },
    simpang: { ikon: 'M8 2h8v20H8zM12 7h.01M12 12h.01M12 17h.01', kelas: 'simpang', label: T('risiko.simpang'), peringatan: T('risiko.simpangPeringatan') },
    darurat: { ikon: 'M6 17v-5a6 6 0 0 1 12 0v5M4 17h16v4H4zM12 2v1M4 5l1 1M20 5l-1 1', kelas: 'darurat', label: T('risiko.darurat'), peringatan: T('risiko.daruratPeringatan') },
  };

  function risikoInfo(t) {
    return RISIKO_JENIS[t && t.kategori] || { ikon: 'M12 6v7M12 18h.01', kelas: 'lain', label: T('risiko.titik'), peringatan: T('risiko.umumPeringatan') };
  }

  function angka(n, desimal) {
    if (typeof n !== 'number' || !isFinite(n)) return '-';
    return new Intl.NumberFormat(T.lokal, { minimumFractionDigits: desimal, maximumFractionDigits: desimal }).format(n);
  }

  function formatAngka(n) { return angka(n, 0); }
  function formatIndeks(n) { return angka(n, 4); }

  function formatJarak(m) {
    if (typeof m !== 'number' || !isFinite(m)) return '-';
    return m >= 1000 ? angka(m / 1000, 1) + ' km' : angka(m, 0) + ' m';
  }

  function formatTanggalIso(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return String(iso || '');
    return new Intl.DateTimeFormat(T.lokal, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(+m[1], m[2] - 1, +m[3]));
  }

  function risikoEl(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // Nama dan keterangan titik pantau disusun dari jalan dan jenis air; nama
  // jalan dan nama fasilitas tidak diterjemahkan.
  function namaTitik(t) {
    if (t.jalan && t.kategori === 'banjir') return T('risiko.banjirDi', { jalan: t.jalan });
    if (t.jalan && t.kategori === 'simpang') return T('risiko.simpangDi', { jalan: t.jalan });
    return t.nama || risikoInfo(t).label;
  }

  function keteranganTitik(t) {
    if (t.jalan && t.air) return T('risiko.banjirKet', { jalan: t.jalan, air: T.nilai(t.air) });
    return T.nilai(t.keterangan || '');
  }

  function ikonRisiko(info) {
    var ikon = risikoEl('span', 'legend-dot legend-dot-' + info.kelas);
    ikon.setAttribute('aria-hidden', 'true');
    ikon.appendChild(ikonSvg(info.ikon));
    return ikon;
  }

  // Legenda peta: tertutup di HP, terbuka di layar lebar.
  function isiLegenda() {
    var ul = $('legendaIsi');
    var baris = Object.keys(RISIKO_JENIS).map(function (id) { return [ikonRisiko(RISIKO_JENIS[id]), RISIKO_JENIS[id].label]; });
    var laporan = risikoEl('span', 'laporan-dot laporan-dot-baru');
    laporan.appendChild(ikonKejadian('lainnya'));
    baris.push([laporan, T('lapisan.laporan')]);
    baris.push([risikoEl('span', 'legend-kamera marker-camera'), T('kamera.satu')]);
    baris.push([risikoEl('span', 'legend-kluster marker-kluster marker-kluster-umum', '3'), T('peta.banyakTempat')]);
    baris.forEach(function (b) {
      var li = risikoEl('li', '');
      b[0].setAttribute('aria-hidden', 'true');
      li.appendChild(b[0]);
      li.appendChild(document.createTextNode(b[1]));
      ul.appendChild(li);
    });
    $('legenda').open = window.innerWidth >= 900;
  }
  isiLegenda();

  function buatPopupRisiko(t, info) {
    var box = document.createElement('div');
    box.appendChild(risikoEl('h3', '', namaTitik(t)));

    box.appendChild(risikoEl('p', '', info.label + ', ' + distanceText(t)));
    if (t.alamat) box.appendChild(risikoEl('p', '', t.alamat));
    if (keteranganTitik(t)) box.appendChild(risikoEl('p', '', keteranganTitik(t)));
    if (t.telepon) {
      var telP = risikoEl('p', '', T('kartu.telepon') + ' ');
      var telLink = risikoEl('a', '', t.telepon);
      telLink.href = 'tel:' + String(t.telepon).replace(/[^0-9+]/g, '');
      telP.appendChild(telLink);
      box.appendChild(telP);
    }
    var tanggal = state.risiko && state.risiko.meta ? state.risiko.meta.diperbarui : '';
    box.appendChild(risikoEl('p', 'risk-popup-meta', T('risiko.sumberOsm', { tanggal: formatTanggalIso(tanggal) })));
    box.appendChild(risikoEl('p', 'risk-popup-note', info.peringatan));
    return box;
  }

  function tambahMarkerRisiko(t) {
    if (!t || typeof t.lat !== 'number' || typeof t.lon !== 'number') return;
    var info = risikoInfo(t);
    var el = document.createElement('div');
    el.className = 'marker-risiko marker-risiko-' + info.kelas;
    el.appendChild(ikonSvg(info.ikon));
    el.title = namaTitik(t);
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.setAttribute(
      'aria-label',
      T('risiko.label', { nama: namaTitik(t), jenis: info.label })
    );
    var popup = new GL.Popup({
      offset: 14,
      maxWidth: '280px',
      className: 'risk-popup',
    }).setDOMContent(buatPopupRisiko(t, info));
    var marker = new GL.Marker({ element: el, anchor: 'center' })
      .setLngLat([t.lon, t.lat])
      .setPopup(popup)
      .addTo(map);
    var entry = {
      marker: marker,
      el: el,
      popup: popup,
      kategori: t.kategori,
      data: t,
      info: info,
    };
    popup.on('open', function () {
      el.classList.add('is-open');
    });
    popup.on('close', function () {
      el.classList.remove('is-open');
    });
    pantauPopup(popup, el);
    state.riskEntries.push(entry);
    if (t.id) state.riskById.set(t.id, entry);
  }

  function fokusRisiko(id) {
    var entry = state.riskById.get(id);
    if (!entry || !entry.data) return;
    var t = entry.data;
    var perlu = t.kategori === 'darurat' ? 'darurat' : 'risiko';
    if (state.overlays[perlu] === false) {
      state.overlays[perlu] = true;
      var kotak = $(perlu === 'darurat' ? 'layerDarurat' : 'layerRisiko');
      if (kotak) kotak.checked = true;
      applyRiskVisibility();
    }
    gulirKePeta();
    if (typeof map.flyTo === 'function') {
      map.flyTo({
        center: [t.lon, t.lat],
        zoom: 16.5,
        pitch: state.is3D ? 55 : 0,
        bearing: state.is3D ? -20 : 0,
        speed: 0.8,
        essential: true,
      });
    }
    if (entry.popup && !entry.popup.isOpen()) entry.marker.togglePopup();
    actionStatus(
      T('risiko.menampilkan', { nama: namaTitik(t) })
    );
  }

  function renderSiaga(gagal) {
    var risiko = $('siagaRisiko');
    var titikBox = $('siagaTitik');
    risiko.textContent = '';
    titikBox.textContent = '';
    var data = state.risiko;
    if (!data || !data.meta) {
      var pesan = gagal ? T('risiko.gagal') : T('risiko.memuat');
      risiko.appendChild(risikoEl('p', 'hint', pesan));
      titikBox.appendChild(risikoEl('p', 'hint', pesan));
      return;
    }

    // Risiko: angka tingkat kabupaten
    var profil = data.profil || {};
    risiko.appendChild(risikoEl('h3', '', T('risiko.judul')));
    risiko.appendChild(risikoEl('p', 'siaga-note', T('risiko.tahun', { tahun: String(profil.tahun || '-') })));
    var banjir = (profil.terpapar || []).find(function (r) { return String(r.nama || '').toLowerCase() === 'banjir'; });
    var stats = risikoEl('dl', 'siaga-stats');
    [
      [T('risiko.tingkat'), T.nilai(profil.kategori || '-'), T('risiko.indeks', { n: formatIndeks(profil.indeks_risiko) })],
      [T('risiko.terpapar'), formatAngka(banjir && banjir.jiwa), T('risiko.dariPenduduk', { n: formatAngka(profil.penduduk) })],
      [T('risiko.rumah'), formatAngka(profil.rumah_risiko_tinggi_banjir), T('risiko.risikoTinggi')],
    ].forEach(function (s) {
      var box = risikoEl('div', 'siaga-stat');
      box.appendChild(risikoEl('dt', '', s[0]));
      var dd = risikoEl('dd', '');
      dd.appendChild(risikoEl('strong', '', s[1]));
      dd.appendChild(document.createTextNode(' ' + s[2]));
      box.appendChild(dd);
      stats.appendChild(box);
    });
    risiko.appendChild(stats);
    if (profil.terpapar && profil.terpapar.length) {
      var det = risikoEl('details', 'lipat');
      det.appendChild(risikoEl('summary', '', T('risiko.perBahaya')));
      var ul = document.createElement('ul');
      profil.terpapar.forEach(function (row) {
        ul.appendChild(risikoEl('li', '', T('risiko.jiwa', { nama: T.nilai(row.nama || '-'), n: formatAngka(row.jiwa) })));
      });
      det.appendChild(ul);
      risiko.appendChild(det);
    }
    var sumber = risikoEl('p', 'siaga-source', T('umum.sumberLabel') + ' ');
    var tautan = risikoEl('a', '', 'InaRISK BNPB');
    tautan.href = 'https://inarisk.bnpb.go.id/';
    tautan.target = '_blank';
    tautan.rel = 'noopener';
    sumber.appendChild(tautan);
    risiko.appendChild(sumber);

    // Titik pantau
    var urut = (data.titik || [])
      .filter(function (t) { return t && typeof t.lat === 'number' && typeof t.lon === 'number'; })
      .sort(function (a, b) { return jarakM(a) - jarakM(b); });
    titikBox.appendChild(risikoEl('h3', '', T('risiko.titikJumlah', { n: urut.length })));
    titikBox.appendChild(risikoEl('p', 'siaga-note', T('risiko.titikCatatan')));
    var legenda = risikoEl('ul', 'siaga-legend');
    Object.keys(RISIKO_JENIS).forEach(function (id) {
      var info = RISIKO_JENIS[id];
      var li = risikoEl('li', '');
      li.appendChild(ikonRisiko(info));
      li.appendChild(document.createTextNode(info.label));
      legenda.appendChild(li);
    });
    titikBox.appendChild(legenda);
    var list = risikoEl('ul', 'siaga-list');
    urut.forEach(function (t) {
      var info = risikoInfo(t);
      var li = risikoEl('li', 'siaga-item');
      li.appendChild(ikonRisiko(info));
      var body = risikoEl('div', 'siaga-item-body');
      body.appendChild(risikoEl('strong', '', namaTitik(t)));
      body.appendChild(risikoEl('span', 'siaga-item-meta', distanceText(t)));
      li.appendChild(body);
      var btn = risikoEl('button', 'siaga-focus', T('umum.lihat'));
      btn.type = 'button';
      btn.setAttribute('aria-label', T('umum.lihatDiPeta', { nama: namaTitik(t) }));
      btn.addEventListener('click', function () { fokusRisiko(t.id); });
      li.appendChild(btn);
      list.appendChild(li);
    });
    titikBox.appendChild(list);
  }

  // ---------- Laporan warga near-realtime (Fase 2) ----------
  // Backend: Cloudflare Workers + D1 (folder backend/). Frontend hanya polling
  // JSON tiap 25 detik saat tab terlihat; API lintas-origin tidak di-cache SW.

  var LAPORAN_POLL_MS = 25000;
  var LAPORAN_MAKS = 100;
  var turnstileScriptPromise = null;

  function laporanApiUrl() {
    var url = String(CFG.laporanApiUrl || '').trim().replace(/\/+$/, '');
    if (!url) return '';
    if (/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:\/[A-Za-z0-9._~\-/]*)?$/.test(url)) return url;
    if (/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/[A-Za-z0-9._~\-/]*)?$/.test(url)) return url;
    return '';
  }

  function turnstileSiteKey() {
    var key = String(CFG.turnstileSiteKey || '').trim();
    return /^[A-Za-z0-9_-]{10,80}$/.test(key) ? key : '';
  }

  function tabTerlihat() {
    return document.visibilityState !== 'hidden';
  }

  function judulLaporan(item) {
    return item.jenis === 'kejadian' && KEJADIAN[item.kategori] ? KEJADIAN[item.kategori].label : item.judul;
  }

  function labelStatusLaporan(item) {
    return T(item.status === 'terverifikasi' ? 'status.terverifikasi' : 'status.belum');
  }

  function waktuLalu(iso) {
    var menit = Math.floor((Date.now() - Date.parse(iso)) / 60000);
    if (!isFinite(menit)) return '';
    var relatif = new Intl.RelativeTimeFormat(T.lokal, { numeric: 'auto' });
    if (menit < 1) return relatif.format(0, 'second');
    if (menit < 60) return relatif.format(-menit, 'minute');
    if (menit < 1440) return relatif.format(-Math.floor(menit / 60), 'hour');
    return relatif.format(-Math.floor(menit / 1440), 'day');
  }

  function formatWaktuIso(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat(T.lokal, {
      day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(d);
  }

  function normalisasiLaporan(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var id = typeof raw.id === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(raw.id) ? raw.id : '';
    if (!id) return null;
    var adaTitik = typeof raw.lat === 'number' && typeof raw.lon === 'number' &&
      isFinite(raw.lat) && isFinite(raw.lon) && Math.abs(raw.lat) <= 90 && Math.abs(raw.lon) <= 180;
    var patokan = typeof raw.location_text === 'string' ? raw.location_text.trim().slice(0, 160) : '';
    // Tanpa titik maupun patokan = data tidak lengkap.
    if (!adaTitik && !patokan) return null;
    var expires = typeof raw.expires_at === 'string' ? raw.expires_at : '';
    var created = typeof raw.created_at === 'string' ? raw.created_at : '';
    if (!expires || !(Date.parse(expires) > Date.now())) return null;
    function teks(v, maks) {
      return typeof v === 'string' ? v.trim().slice(0, maks) : '';
    }
    return {
      id: id,
      jenis: raw.jenis === 'koreksi' || raw.jenis === 'kejadian' ? raw.jenis : 'usul',
      judul: teks(raw.judul, 120) || T('laporan.satu'),
      kategori: teks(raw.kategori, 60),
      deskripsi: teks(raw.deskripsi, 600),
      perubahan: teks(raw.perubahan, 80),
      lat: adaTitik ? raw.lat : null,
      lon: adaTitik ? raw.lon : null,
      patokan: patokan,
      metode: teks(raw.location_method, 20),
      akurasi: typeof raw.accuracy_m === 'number' && isFinite(raw.accuracy_m) ? raw.accuracy_m : null,
      wilayah: teks(raw.wilayah, 40),
      status: raw.status === 'terverifikasi' ? 'terverifikasi' : 'baru',
      sumber: 'warga',
      created_at: created,
      expires_at: expires,
    };
  }

  function laporanAktif() {
    var now = Date.now();
    return (state.laporan || []).filter(function (item) {
      return item && Date.parse(item.expires_at) > now;
    });
  }

  function punyaTitik(item) {
    return typeof item.lat === 'number' && typeof item.lon === 'number';
  }

  function applyLaporanVisibility() {
    var tampil = state.overlays.laporan !== false;
    state.laporanEntries.forEach(function (entry) {
      entry.el.style.display = tampil ? '' : 'none';
      if (!tampil && entry.popup && entry.popup.isOpen()) entry.marker.togglePopup();
    });
    jadwalkanKluster();
  }

  // Judul kejadian selalu dari kategori; laporan lama memakai judul pelapor.
  function rincianLaporan(item) {
    return [
      item.jenis === 'kejadian' ? '' : T(item.jenis === 'koreksi' ? 'laporan.koreksi' : 'laporan.usul', { kategori: T.nilai(item.kategori || '-') }),
      T.nilai(item.wilayah),
      waktuLalu(item.created_at),
    ].filter(Boolean).join(', ');
  }

  function lencanaStatus(item) {
    var ok = item.status === 'terverifikasi';
    return risikoEl('span', 'laporan-badge ' + (ok ? 'laporan-badge-ok' : 'laporan-badge-baru'), labelStatusLaporan(item));
  }

  function buatPopupLaporan(item) {
    var box = risikoEl('div', 'laporan-popup-body');
    box.appendChild(risikoEl('h3', '', judulLaporan(item)));
    box.appendChild(lencanaStatus(item));
    box.appendChild(risikoEl('p', 'laporan-jenis', rincianLaporan(item)));
    if (item.perubahan) box.appendChild(risikoEl('p', 'laporan-jenis', T('laporan.yangSalah', { nilai: T.nilai(item.perubahan) })));
    if (item.deskripsi) box.appendChild(risikoEl('p', 'laporan-deskripsi', item.deskripsi));
    if (item.patokan) box.appendChild(risikoEl('p', 'laporan-jenis', T('titik.patokan', { patokan: item.patokan })));
    if (item.metode === 'gps' && item.akurasi !== null) {
      box.appendChild(risikoEl('p', 'risk-popup-meta', T('laporan.gps', { jarak: formatJarak(item.akurasi) })));
    }
    box.appendChild(risikoEl('p', 'risk-popup-meta',
      T('laporan.waktu', { dibuat: formatWaktuIso(item.created_at) || '-', sampai: formatWaktuIso(item.expires_at) })));
    box.appendChild(risikoEl('p', 'risk-popup-note', T('laporan.catatan')));
    return box;
  }

  function buatMarkerLaporan(item) {
    var terverifikasi = item.status === 'terverifikasi';
    var el = document.createElement('div');
    el.className = 'marker-laporan ' + (terverifikasi ? 'marker-laporan-terverifikasi' : 'marker-laporan-baru');
    el.title = judulLaporan(item);
    if (item.jenis === 'kejadian') {
      el.classList.add('marker-kejadian');
      el.appendChild(ikonKejadian(item.kategori));
    }
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.setAttribute(
      'aria-label',
      T('laporan.label', { judul: judulLaporan(item), status: labelStatusLaporan(item) })
    );
    var popup = new GL.Popup({
      offset: 16,
      maxWidth: '300px',
      className: 'risk-popup laporan-popup',
    }).setDOMContent(buatPopupLaporan(item));
    var marker = new GL.Marker({ element: el, anchor: 'center' })
      .setLngLat([item.lon, item.lat])
      .setPopup(popup)
      .addTo(map);
    popup.on('open', function () {
      el.classList.add('is-open');
    });
    popup.on('close', function () {
      el.classList.remove('is-open');
    });
    pantauPopup(popup, el);
    return { id: item.id, marker: marker, el: el, popup: popup, data: item };
  }

  function hapusMarkerLaporan(entry) {
    if (!entry) return;
    if (entry.popup && entry.popup.isOpen()) {
      if (typeof entry.popup.remove === 'function') entry.popup.remove();
      else entry.popup.close();
    }
    if (entry.marker && typeof entry.marker.remove === 'function') entry.marker.remove();
    if (entry.el && entry.el.parentNode) entry.el.parentNode.removeChild(entry.el);
  }

  function renderLaporanMarkers() {
    var items = laporanAktif().filter(punyaTitik);
    var byId = new Map();
    items.forEach(function (item) {
      byId.set(item.id, item);
    });
    state.laporanEntries.slice().forEach(function (entry) {
      if (!byId.has(entry.id)) hapusMarkerLaporan(entry);
    });
    var baru = [];
    items.forEach(function (item) {
      var ada = state.laporanById.get(item.id);
      if (ada) {
        var lama = ada.data || {};
        var sama =
          lama.status === item.status &&
          lama.judul === item.judul &&
          lama.deskripsi === item.deskripsi &&
          lama.jenis === item.jenis &&
          lama.kategori === item.kategori &&
          lama.perubahan === item.perubahan &&
          lama.wilayah === item.wilayah &&
          lama.patokan === item.patokan &&
          lama.akurasi === item.akurasi &&
          lama.lat === item.lat &&
          lama.lon === item.lon &&
          lama.created_at === item.created_at &&
          lama.expires_at === item.expires_at;
        if (sama) {
          baru.push(ada);
          return;
        }
        hapusMarkerLaporan(ada);
      }
      var entry = buatMarkerLaporan(item);
      if (entry) baru.push(entry);
    });
    state.laporanEntries = baru;
    state.laporanById = new Map(baru.map(function (entry) { return [entry.id, entry]; }));
    applyLaporanVisibility();
  }

  function buangLaporanKedaluwarsa() {
    var sebelum = (state.laporan || []).length;
    var sekarang = Date.now();
    state.laporan = (state.laporan || []).filter(function (item) {
      return item && Date.parse(item.expires_at) > sekarang;
    });
    if (state.laporan.length !== sebelum) {
      renderLaporanMarkers();
      renderSiagaLaporan();
    }
  }

  function muatLaporan() {
    var api = laporanApiUrl();
    if (!api || !tabTerlihat() || state.laporanFetching) return Promise.resolve(false);
    state.laporanFetching = true;
    return fetch(api + '/api/laporan?limit=' + LAPORAN_MAKS, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
    })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        var list = data && Array.isArray(data.items) ? data.items : [];
        var bersih = [];
        var terlihat = {};
        list.forEach(function (raw) {
          var item = normalisasiLaporan(raw);
          if (item && !terlihat[item.id]) {
            terlihat[item.id] = true;
            bersih.push(item);
          }
        });
        bersih.sort(function (a, b) {
          return Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0);
        });
        state.laporan = bersih.slice(0, LAPORAN_MAKS);
        state.laporanLastFetch = Date.now();
        state.laporanGagal = false;
        renderLaporanMarkers();
        renderSiagaLaporan();
        return true;
      })
      .catch(function (err) {
        state.laporanGagal = true;
        state.laporanLastFetch = Date.now();
        if (window.console && console.warn) console.warn('[laporan] ' + ((err && err.message) || err));
        buangLaporanKedaluwarsa();
        renderSiagaLaporan();
        return false;
      })
      .then(function (ok) {
        state.laporanFetching = false;
        return ok;
      });
  }

  function aturTimerLaporan() {
    if (state.laporanTimer) {
      clearInterval(state.laporanTimer);
      state.laporanTimer = null;
    }
    if (!laporanApiUrl() || !tabTerlihat()) return;
    state.laporanTimer = setInterval(function () {
      if (!tabTerlihat()) return;
      buangLaporanKedaluwarsa();
      muatLaporan();
    }, LAPORAN_POLL_MS);
  }

  function mulaiLaporan() {
    if (!laporanApiUrl()) {
      renderSiagaLaporan();
      return;
    }
    renderSiagaLaporan();
    aturTimerLaporan();
    if (tabTerlihat()) muatLaporan();
  }

  function laporanPerluSegar() {
    return !state.laporanLastFetch || Date.now() - state.laporanLastFetch >= 20000;
  }

  function laporanSaatTerlihat() {
    if (!tabTerlihat()) {
      if (state.laporanTimer) {
        clearInterval(state.laporanTimer);
        state.laporanTimer = null;
      }
      return;
    }
    aturTimerLaporan();
    if (laporanApiUrl() && laporanPerluSegar()) muatLaporan();
  }

  function segarkanLaporanJikaPerlu() {
    if (tabTerlihat() && laporanApiUrl() && laporanPerluSegar()) muatLaporan();
  }

  function fokusLaporan(id) {
    var entry = state.laporanById.get(id);
    if (!entry) return;
    if (state.overlays.laporan === false) {
      state.overlays.laporan = true;
      var kotak = $('layerLaporan');
      if (kotak) kotak.checked = true;
      applyLaporanVisibility();
    }
    gulirKePeta();
    var d = entry.data;
    if (typeof map.flyTo === 'function') {
      map.flyTo({
        center: [d.lon, d.lat],
        zoom: 16.5,
        pitch: state.is3D ? 55 : 0,
        bearing: state.is3D ? -20 : 0,
        speed: 0.8,
        essential: true,
      });
    }
    if (entry.popup && !entry.popup.isOpen()) entry.marker.togglePopup();
    actionStatus(
      T('laporan.menampilkan', { judul: judulLaporan(d), status: labelStatusLaporan(d) })
    );
  }

  function renderSiagaLaporan() {
    var root = $('isiLaporan');
    root.textContent = '';
    if (!laporanApiUrl()) {
      root.appendChild(risikoEl('p', 'siaga-note', T('laporan.nonaktif')));
      return;
    }
    var aktif = laporanAktif().filter(function (i) { return !state.kelurahan || i.wilayah === state.kelurahan; });
    root.appendChild(risikoEl('h3', '', T(aktif.length ? 'laporan.judulJumlah' : 'lapisan.laporan', { n: aktif.length })));
    root.appendChild(risikoEl('p', 'siaga-note',
      state.laporanGagal ? T('laporan.lama')
        : state.laporanLastFetch ? T('laporan.hati')
          : T('laporan.memuat')));
    if (!aktif.length) {
      if (state.laporanLastFetch) {
        root.appendChild(risikoEl('p', 'empty', state.kelurahan
          ? T('laporan.kosongKelurahan')
          : T('laporan.kosong')));
      }
      return;
    }
    var ul = risikoEl('ul', 'siaga-list laporan-list');
    aktif.forEach(function (item) {
      var li = risikoEl('li', 'siaga-item laporan-item');
      var dot = risikoEl('span', 'laporan-dot ' + (item.status === 'terverifikasi' ? 'laporan-dot-ok' : 'laporan-dot-baru'), '');
      dot.setAttribute('aria-hidden', 'true');
      if (item.jenis === 'kejadian') dot.appendChild(ikonKejadian(item.kategori));
      li.appendChild(dot);
      var body = risikoEl('div', 'siaga-item-body');
      body.appendChild(risikoEl('strong', '', judulLaporan(item)));
      body.appendChild(lencanaStatus(item));
      body.appendChild(risikoEl('span', 'siaga-item-meta', rincianLaporan(item)));
      if (item.patokan) body.appendChild(risikoEl('span', 'laporan-patokan', T('titik.patokan', { patokan: item.patokan })));
      if (item.deskripsi) {
        body.appendChild(risikoEl('span', 'laporan-patokan', item.deskripsi.length > 140 ? item.deskripsi.slice(0, 137) + '…' : item.deskripsi));
      }
      li.appendChild(body);
      // Laporan yang hanya memakai patokan tidak punya titik di peta.
      if (punyaTitik(item)) {
        var btn = risikoEl('button', 'siaga-focus', T('umum.lihat'));
        btn.type = 'button';
        btn.setAttribute('aria-label', T('umum.lihatDiPeta', { nama: judulLaporan(item) }));
        btn.addEventListener('click', function () { fokusLaporan(item.id); });
        li.appendChild(btn);
      }
      ul.appendChild(li);
    });
    root.appendChild(ul);
  }

  // ---------- Pengiriman laporan ke API ----------


  function kirimKeApi(payload) {
    var api = laporanApiUrl();
    var pemutus = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (pemutus) pemutus.abort(); }, 20000);
    return fetch(api + '/api/laporan', {
      method: 'POST',
      signal: pemutus ? pemutus.signal : undefined,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
      credentials: 'omit',
    }).then(function (res) {
      return res
        .json()
        .catch(function () {
          return {};
        })
        .then(function (data) {
          return { status: res.status, ok: res.ok, data: data || {} };
        });
    }).finally(function () { clearTimeout(timer); });
  }

  function muatSkripTurnstile() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    if (turnstileScriptPromise) return turnstileScriptPromise;
    turnstileScriptPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true;
      s.defer = true;
      s.onload = function () {
        resolve(window.turnstile || null);
      };
      s.onerror = function () {
        turnstileScriptPromise = null;
        reject(new Error('pemeriksaan keamanan gagal dimuat'));
      };
      document.head.appendChild(s);
    });
    return turnstileScriptPromise;
  }

  // Satu widget untuk dua form: dipasang ulang di form yang sedang dibuka.
  function siapkanTurnstile(idKotak) {
    var box = $(idKotak);
    var key = turnstileSiteKey();
    box.hidden = !laporanApiUrl() || !key;
    if (box.hidden || state.turnstileKotak === idKotak) return;
    if (window.turnstile && state.turnstileWidget != null) window.turnstile.remove(state.turnstileWidget);
    state.turnstileWidget = null;
    state.turnstileToken = '';
    state.turnstileKotak = idKotak;
    muatSkripTurnstile()
      .then(function (ts) {
        if (!ts || state.turnstileKotak !== idKotak || state.turnstileWidget != null) return;
        box.textContent = '';
        var kosongkan = function () { state.turnstileToken = ''; };
        state.turnstileWidget = ts.render(box, {
          sitekey: key,
          theme: 'light',
          language: T.bahasa,
          callback: function (token) { state.turnstileToken = token || ''; },
          'expired-callback': kosongkan,
          'error-callback': kosongkan,
        });
      })
      .catch(function (err) {
        state.turnstileKotak = '';
        box.textContent = T('kirim.keamananGagal');
        catatMasalah('turnstile', err);
      });
  }

  function resetTurnstile() {
    state.turnstileToken = '';
    if (window.turnstile && state.turnstileWidget != null) {
      try {
        window.turnstile.reset(state.turnstileWidget);
      } catch (err) {
        // abaikan
      }
    }
  }

  function loadRisiko() {
    fetch('data/risiko.json')
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        if (!data || !data.meta) throw new Error('format data risiko tidak dikenal');
        state.risiko = data;
        (data.titik || []).forEach(tambahMarkerRisiko);
        ensureRiskLayers();
        applyOverlayVisibility();
        renderSiaga();
      })
      .catch(function (err) {
        console.warn('[risiko] ' + (err.message || err));
        state.risiko = null;
        renderSiaga(true);
      });
  }

  // ---------- BMKG: peringatan dini, prakiraan cuaca, gempa ----------
  // Data terbuka BMKG (https://www.bmkg.go.id/data), diambil langsung oleh browser
  // dan tidak di-cache service worker. Kegagalan selalu ditulis sebagai gagal,
  // tidak pernah sebagai "tidak ada peringatan".

  var BMKG = 'https://www.bmkg.go.id/';
  var BMKG_ULANG_GAGAL_MS = 60000;
  var BMKG_KODE_BAWAAN = { nama: 'Kebondalem', kode: '33.24.15.1006' };
  var ARAH_ANGIN = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  var bmkg = {
    peringatan: { umur: 5 * 60000 },
    gempa: { umur: 5 * 60000 },
    cuaca: {}, // per kode kelurahan
    tampil: {}, // kunci isi yang sedang tampil, agar rincian yang dibuka tidak tertutup lagi
    diumumkan: '',
  };

  function ambilBmkg(alamat, sebagaiJson) {
    var pemutus = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (pemutus) pemutus.abort(); }, 20000);
    return fetch(BMKG + alamat, { credentials: 'omit', signal: pemutus ? pemutus.signal : undefined })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return sebagaiJson ? res.json() : res.text();
      })
      .then(function (isi) { clearTimeout(timer); return isi; }, function (err) { clearTimeout(timer); throw err; });
  }

  // Memuat satu sumber bila sudah basi. Data lama dipertahankan saat gagal.
  function muatBmkg(sumber, ambil, gambar) {
    var umur = sumber.gagal ? BMKG_ULANG_GAGAL_MS : sumber.umur;
    if (sumber.memuat || (sumber.dicoba && Date.now() - sumber.dicoba < umur)) return;
    sumber.memuat = true;
    sumber.dicoba = Date.now();
    ambil().then(function (data) {
      sumber.data = data;
      sumber.waktu = Date.now();
      sumber.gagal = false;
    }).catch(function (err) {
      sumber.gagal = true;
      console.warn('[bmkg] ' + ((err && err.message) || err));
    }).then(function () {
      sumber.memuat = false;
      gambar();
    });
  }

  function bacaXml(teks) {
    var doc = new DOMParser().parseFromString(teks, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('XML tidak bisa dibaca');
    return doc;
  }

  function isiXml(el, nama) {
    var n = el.getElementsByTagName(nama)[0];
    return n ? n.textContent.trim() : '';
  }

  // Titik uji: tengah tiap kelurahan, atau pusat kecamatan bila batas belum dimuat.
  function kenaKecamatan(poligon) {
    var ring = poligon.trim().split(/\s+/).map(function (p) {
      var a = p.split(',').map(Number);
      return [a[1], a[0]]; // CAP menulis lintang dulu
    });
    if (ring.length < 4 || ring.some(function (p) { return !isFinite(p[0]) || !isFinite(p[1]); })) {
      throw new Error('poligon peringatan tidak dikenal');
    }
    var titik = state.admin
      ? state.admin.features.map(function (f) { return f.properties.titik_label; })
      : [CENTER_LNGLAT];
    return titik.some(function (t) { return dalamRing(ring, t[1], t[0]); });
  }

  function bacaPeringatan(teks) {
    var alert = bacaXml(teks).documentElement;
    if (alert.localName !== 'alert') throw new Error('format CAP tidak dikenal');
    if (!isiXml(alert, 'status') || !isiXml(alert, 'msgType')) throw new Error('isi CAP tidak lengkap');
    if (isiXml(alert, 'status') !== 'Actual' || isiXml(alert, 'msgType') === 'Cancel') return null;
    var p = {
      judul: isiXml(alert, 'headline') || isiXml(alert, 'event'),
      isi: isiXml(alert, 'description'),
      mulai: Date.parse(isiXml(alert, 'effective')),
      sampai: Date.parse(isiXml(alert, 'expires')),
      poligon: Array.prototype.map.call(alert.getElementsByTagName('polygon'), function (el) { return el.textContent; }),
    };
    if (!p.judul || !isFinite(p.mulai) || !isFinite(p.sampai) || !p.poligon.length) throw new Error('isi CAP tidak lengkap');
    return p;
  }

  function ambilPeringatan() {
    return ambilBmkg('alerts/nowcast/' + (T.bahasa === 'en' ? 'en' : 'id')).then(function (teks) {
      var doc = bacaXml(teks);
      if (!doc.getElementsByTagName('channel').length) throw new Error('format RSS tidak dikenal');
      var tautan = Array.prototype.filter.call(doc.getElementsByTagName('item'), function (item) {
        // Satu peringatan berlaku beberapa jam; yang terbit lebih dari sehari lalu dilewati.
        var terbit = Date.parse(isiXml(item, 'pubDate'));
        return /Jawa Tengah\s*$/.test(isiXml(item, 'title')) && !(Date.now() - terbit > 86400000);
      }).map(function (item) {
        var m = /^https:\/\/www\.bmkg\.go\.id\/(alerts\/nowcast\/(?:id|en)\/[A-Za-z0-9_]+\.xml)$/.exec(isiXml(item, 'link'));
        if (!m) throw new Error('tautan peringatan tidak dikenal');
        return m[1];
      });
      var gagal = {};
      var galat = null;
      return Promise.all(tautan.map(function (t) {
        return ambilBmkg(t).then(bacaPeringatan).then(function (p) {
          if (p) p.tautan = t;
          return p;
        }).catch(function (err) {
          gagal[t] = true;
          galat = err;
          return null;
        });
      })).then(function (semua) {
        var terbaca = semua.filter(Boolean);
        if (!galat) return terbaca;
        // Satu berkas gagal tidak boleh menyembunyikan peringatan lain yang terbaca.
        bmkg.peringatan.data = terbaca.concat((bmkg.peringatan.data || []).filter(function (p) { return gagal[p.tautan]; }));
        throw galat;
      });
    });
  }

  function peringatanAktif() {
    return (bmkg.peringatan.data || []).filter(function (p) {
      return p.sampai > Date.now() && p.poligon.some(kenaKecamatan);
    }).sort(function (a, b) { return a.mulai - b.mulai; });
  }

  function ambilGempa() {
    return ambilBmkg('publik/gempa', true).then(function (data) {
      var g = data && data.Infogempa && data.Infogempa.gempa;
      var titik = g ? String(g.Coordinates).split(',').map(Number) : [];
      var waktu = g ? Date.parse(g.DateTime) : NaN;
      if (titik.length !== 2 || !isFinite(titik[0]) || !isFinite(titik[1]) || !isFinite(waktu) || !g.Magnitude) {
        throw new Error('format gempa tidak dikenal');
      }
      return {
        waktu: waktu,
        magnitudo: Number(g.Magnitude),
        kedalaman: String(g.Kedalaman || '-'),
        wilayah: String(g.Wilayah || ''),
        potensi: String(g.Potensi || ''),
        dirasakan: String(g.Dirasakan || ''),
        jarak: haversineM(DEFAULT_CENTER, titik),
      };
    });
  }

  function kelurahanCuaca() {
    var f = state.kelurahan && state.admin && state.admin.features.find(function (x) {
      return x.properties.nama === state.kelurahan;
    });
    return f ? f.properties : BMKG_KODE_BAWAAN;
  }

  function sumberCuaca() {
    var kode = kelurahanCuaca().kode;
    if (!bmkg.cuaca[kode]) bmkg.cuaca[kode] = { umur: 60 * 60000 };
    return bmkg.cuaca[kode];
  }

  function ambilCuaca(kode) {
    return ambilBmkg('publik/cuaca/' + kode, true).then(function (data) {
      if (!data || !data.lokasi || data.lokasi.adm4 !== kode) throw new Error('lokasi prakiraan tidak cocok');
      var baris = [].concat.apply([], data.data[0].cuaca).filter(function (c) {
        return c && isFinite(Date.parse(c.datetime)) && typeof c.t === 'number' && c.weather_desc;
      });
      if (!baris.length) throw new Error('prakiraan kosong');
      return baris;
    });
  }

  // Semua jam BMKG ditulis dalam WIB, apa pun zona waktu perangkat.
  function formatWib(ms, opsi) {
    opsi.timeZone = 'Asia/Jakarta';
    return new Intl.DateTimeFormat(T.lokal, opsi).format(new Date(ms));
  }
  function jamWib(ms) { return formatWib(ms, { hour: '2-digit', minute: '2-digit', hour12: false }); }
  function waktuWib(ms) {
    return formatWib(ms, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) + ' WIB';
  }

  function gambarUlang(id, kunci, isi) {
    if (bmkg.tampil[id] === kunci) return;
    bmkg.tampil[id] = kunci;
    var box = $(id);
    box.textContent = '';
    isi(box);
  }

  function sumberBmkg(box, alamat, sumber) {
    var p = risikoEl('p', 'siaga-source', T('umum.sumberLabel') + ' ');
    var a = risikoEl('a', '', 'BMKG');
    a.href = BMKG + alamat;
    a.target = '_blank';
    a.rel = 'noopener';
    p.appendChild(a);
    if (sumber.waktu) p.appendChild(document.createTextNode(', ' + T('bmkg.diambil', { waktu: waktuWib(sumber.waktu) })));
    box.appendChild(p);
  }

  function teksResmi(tag, kelas, teks) {
    var el = risikoEl(tag, kelas, teks);
    el.lang = 'id'; // teks asli BMKG, tidak diterjemahkan
    return el;
  }

  function renderPeringatan() {
    var s = bmkg.peringatan;
    var aktif = peringatanAktif();
    var pertama = aktif[0];
    var note = $('bmkgNote');
    note.hidden = !pertama;
    note.textContent = pertama ? T('bmkg.pita', { judul: pertama.judul, sampai: jamWib(pertama.sampai) }) : '';
    if (pertama && bmkg.diumumkan !== note.textContent) {
      bmkg.diumumkan = note.textContent;
      actionStatus(note.textContent);
    }
    gambarUlang('bmkgPeringatan', JSON.stringify([s.waktu, s.gagal, aktif.map(function (p) { return p.tautan; })]), function (box) {
      box.appendChild(risikoEl('h3', '', T('bmkg.peringatan')));
      if (s.gagal) box.appendChild(risikoEl('p', 'siaga-alert', T('bmkg.peringatanGagal')));
      else if (!s.waktu) box.appendChild(risikoEl('p', 'siaga-note', T('bmkg.memuat')));
      else if (!aktif.length) box.appendChild(risikoEl('p', '', T('bmkg.peringatanKosong')));
      aktif.forEach(function (p) {
        var kartu = risikoEl('div', 'siaga-alert bmkg-peringatan');
        kartu.appendChild(risikoEl('strong', '', p.judul));
        kartu.appendChild(risikoEl('p', '', T('bmkg.berlaku', { mulai: waktuWib(p.mulai), sampai: waktuWib(p.sampai) })));
        var rinci = risikoEl('details', 'lipat');
        rinci.appendChild(risikoEl('summary', '', T('bmkg.selengkapnya')));
        rinci.appendChild(risikoEl('p', 'bmkg-isi', p.isi));
        kartu.appendChild(rinci);
        box.appendChild(kartu);
      });
      sumberBmkg(box, 'peringatan-dini/curah-hujan/nowcasting', s);
    });
  }

  function barisCuaca(c) {
    var li = risikoEl('li', 'bmkg-jam');
    li.appendChild(risikoEl('span', 'bmkg-pukul', jamWib(Date.parse(c.datetime))));
    var isi = risikoEl('span', 'bmkg-cuaca');
    isi.appendChild(risikoEl('strong', '', (T.bahasa === 'en' && c.weather_desc_en) || c.weather_desc));
    var arah = ARAH_ANGIN.indexOf(c.wd) >= 0 ? T('bmkg.arah' + c.wd) : String(c.wd || '-');
    isi.appendChild(risikoEl('span', 'siaga-item-meta', T('bmkg.rincian', { lembap: angka(c.hu, 0), angin: angka(c.ws, 0), arah: arah })));
    li.appendChild(isi);
    li.appendChild(risikoEl('span', 'bmkg-suhu', angka(c.t, 0) + '°C'));
    return li;
  }

  function renderCuaca() {
    var wilayah = kelurahanCuaca();
    var s = sumberCuaca();
    // Setiap baris berlaku tiga jam; yang sudah lewat tidak ditampilkan.
    var baris = (s.data || []).filter(function (c) { return Date.parse(c.datetime) + 3 * 3600000 > Date.now(); });
    gambarUlang('bmkgCuaca', JSON.stringify([wilayah.kode, s.waktu, s.gagal, baris.length]), function (box) {
      box.appendChild(risikoEl('h3', '', T('bmkg.cuacaDi', { nama: wilayah.nama })));
      if (s.gagal) box.appendChild(risikoEl('p', 'siaga-note', T(baris.length ? 'bmkg.cuacaLama' : 'bmkg.gagal')));
      else if (!s.waktu) box.appendChild(risikoEl('p', 'siaga-note', T('bmkg.memuat')));
      else if (!baris.length) box.appendChild(risikoEl('p', 'siaga-note', T('bmkg.gagal')));
      else box.appendChild(risikoEl('p', 'siaga-note', T('bmkg.cuacaCatatan')));
      var hari = '';
      var daftar = null;
      baris.forEach(function (c) {
        var h = formatWib(Date.parse(c.datetime), { weekday: 'long', day: 'numeric', month: 'long' });
        if (h !== hari) {
          var rinci = risikoEl('details', 'lipat');
          rinci.open = !hari; // hanya hari pertama yang terbuka
          rinci.appendChild(risikoEl('summary', '', h));
          daftar = risikoEl('ul', 'bmkg-daftar');
          rinci.appendChild(daftar);
          box.appendChild(rinci);
          hari = h;
        }
        daftar.appendChild(barisCuaca(c));
      });
      sumberBmkg(box, 'cuaca/prakiraan-cuaca/' + wilayah.kode, s);
    });
  }

  function renderGempa() {
    var s = bmkg.gempa;
    gambarUlang('bmkgGempa', JSON.stringify([s.waktu, s.gagal]), function (box) {
      box.appendChild(risikoEl('h3', '', T('bmkg.gempa')));
      if (s.gagal) box.appendChild(risikoEl('p', 'siaga-note', T(s.data ? 'bmkg.gempaLama' : 'bmkg.gagal')));
      else if (!s.waktu) box.appendChild(risikoEl('p', 'siaga-note', T('bmkg.memuat')));
      var g = s.data;
      if (g) {
        var kartu = risikoEl('div', 'siaga-stat bmkg-gempa');
        kartu.appendChild(risikoEl('strong', '', T('bmkg.magnitudo', { m: angka(g.magnitudo, 1), dalam: g.kedalaman })));
        kartu.appendChild(risikoEl('p', '', waktuWib(g.waktu)));
        kartu.appendChild(teksResmi('p', '', g.wilayah));
        kartu.appendChild(risikoEl('p', '', T('bmkg.jarak', { jarak: formatAngka(g.jarak / 1000) + ' km' })));
        if (g.potensi) kartu.appendChild(teksResmi('p', '', g.potensi));
        if (g.dirasakan) {
          var rasa = risikoEl('p', '', T('bmkg.dirasakan') + ' ');
          rasa.appendChild(teksResmi('span', '', g.dirasakan));
          kartu.appendChild(rasa);
        }
        box.appendChild(kartu);
      }
      sumberBmkg(box, 'gempabumi', s);
    });
  }

  // Peringatan selalu dipantau; cuaca dan gempa hanya saat sub-tab BMKG terbuka.
  function segarkanBmkg() {
    if (!tabTerlihat()) return;
    renderPeringatan();
    muatBmkg(bmkg.peringatan, ambilPeringatan, renderPeringatan);
    if ($('panelSiaga').hidden || $('siagaBmkg').hidden) return;
    var kode = kelurahanCuaca().kode;
    renderCuaca();
    renderGempa();
    muatBmkg(sumberCuaca(), function () { return ambilCuaca(kode); }, renderCuaca);
    muatBmkg(bmkg.gempa, ambilGempa, renderGempa);
  }

  function mulaiBmkg() {
    segarkanBmkg();
    setInterval(segarkanBmkg, 60000);
    document.addEventListener('visibilitychange', segarkanBmkg);
    window.addEventListener('online', segarkanBmkg);
    $('bmkgNote').addEventListener('click', function () {
      pilihTab('tabBmkg');
      bukaPanel('tabSiaga');
    });
  }

  // ---------- Peta administrasi Kecamatan Kendal (20 kelurahan) ----------
  // Data: data/administrasi-kendal.geojson (dibangun skrip/ambil-batas.mjs dari data BIG).

  function formatLuas(n) {
    if (typeof n !== 'number' || !isFinite(n)) return '-';
    return angka(n, 2);
  }

  function buatPopupAdmin(props) {
    var box = risikoEl('div', 'wilayah-popup');
    box.appendChild(risikoEl('h3', '', props.nama));
    box.appendChild(risikoEl('p', 'risk-popup-meta', T('batas.kelurahanDi')));
    box.appendChild(
      risikoEl(
        'p',
        '',
        T('batas.luas', { n: formatLuas(props.luas_km2) })
      )
    );
    box.appendChild(risikoEl('p', 'risk-popup-meta', T('batas.sumberEdisi')));
    box.appendChild(
      risikoEl(
        'p',
        'risk-popup-note',
        T('batas.catatan')
      )
    );
    return box;
  }

  function tambahMarkerAdmin(f) {
    var props = f && f.properties;
    if (!props || !props.nama || !Array.isArray(props.titik_label)) return;
    var lon = props.titik_label[0];
    var lat = props.titik_label[1];
    if (typeof lon !== 'number' || typeof lat !== 'number' || !isFinite(lon) || !isFinite(lat)) return;
    var el = document.createElement('div');
    el.className = 'marker-admin';
    el.textContent = props.nama;
    el.title = T('kartu.kelurahan', { nama: props.nama });
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.setAttribute(
      'aria-label',
      T('batas.label', { nama: props.nama, n: formatLuas(props.luas_km2) })
    );
    if (/^#[0-9a-f]{6}$/i.test(props.warna || '')) el.style.backgroundColor = props.warna;
    var popup = new GL.Popup({
      offset: 16,
      maxWidth: '280px',
      className: 'risk-popup wilayah-popup',
    }).setDOMContent(buatPopupAdmin(props));
    var marker = new GL.Marker({ element: el, anchor: 'center' })
      .setLngLat([lon, lat])
      .setPopup(popup)
      .addTo(map);
    var entry = { marker: marker, el: el, popup: popup, props: props, geometry: f.geometry || null };
    popup.on('open', function () {
      el.classList.add('is-open');
    });
    popup.on('close', function () {
      el.classList.remove('is-open');
    });
    state.adminEntries.push(entry);
    if (props.id) state.adminById.set(props.id, entry);
  }

  function hitungBoundsGeometri(geom) {
    if (!geom || !geom.coordinates) return null;
    var minLon = Infinity;
    var minLat = Infinity;
    var maxLon = -Infinity;
    var maxLat = -Infinity;
    (function telusur(c) {
      if (!Array.isArray(c) || !c.length) return;
      if (typeof c[0] === 'number' && typeof c[1] === 'number') {
        if (!isFinite(c[0]) || !isFinite(c[1])) return;
        if (c[0] < minLon) minLon = c[0];
        if (c[0] > maxLon) maxLon = c[0];
        if (c[1] < minLat) minLat = c[1];
        if (c[1] > maxLat) maxLat = c[1];
        return;
      }
      c.forEach(telusur);
    })(geom.coordinates);
    if (!isFinite(minLon) || !isFinite(minLat) || !isFinite(maxLon) || !isFinite(maxLat)) return null;
    return [[minLon, minLat], [maxLon, maxLat]];
  }

  function fokusWilayah(id) {
    var entry = state.adminById.get(id);
    if (!entry) return;
    if (state.overlays.admin !== true) {
      state.overlays.admin = true;
      var kotak = $('layerAdmin');
      if (kotak) kotak.checked = true;
      applyOverlayVisibility();
    }
    closeSheet($('wilayahSheet'), true);
    gulirKePeta();
    var sw = hitungBoundsGeometri(entry.geometry);
    if (sw && typeof map.fitBounds === 'function') {
      var bounds = new GL.LngLatBounds(sw[0], sw[1]);
      map.fitBounds(bounds, {
        padding: 40,
        maxZoom: 14.5,
        duration: 800,
        pitch: state.is3D ? 45 : 0,
        bearing: state.is3D ? -20 : 0,
      });
    }
    if (entry.popup && !entry.popup.isOpen()) entry.marker.togglePopup();
    actionStatus(
      T('batas.menampilkan', { nama: entry.props.nama })
    );
  }

  function renderWilayah(gagal) {
    var root = $('wilayahContent');
    if (!root) return;
    root.textContent = '';
    var data = state.admin;
    var fitur = data && Array.isArray(data.features)
      ? data.features.filter(function (f) {
          return f && f.properties && f.properties.nama;
        })
      : [];
    if (!fitur.length) {
      root.appendChild(
        risikoEl(
          'p',
          'hint',
          gagal
            ? T('batas.gagal')
            : T('batas.memuat')
        )
      );
      return;
    }

    root.appendChild(risikoEl('p', 'siaga-note',
      T('batas.catatanJumlah', { n: fitur.length })));
    root.appendChild(risikoEl('p', 'siaga-source', T('batas.sumberEdisi')));

    var labelToggle = risikoEl('label', 'wilayah-toggle');
    var cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.id = 'wilayahLayerToggle';
    cb.checked = state.overlays.admin === true;
    cb.addEventListener('change', function () {
      state.overlays.admin = cb.checked;
      var lay = $('layerAdmin');
      if (lay) lay.checked = cb.checked;
      applyOverlayVisibility();
    });
    labelToggle.appendChild(cb);
    labelToggle.appendChild(document.createTextNode(T('batas.tampilkan')));
    root.appendChild(labelToggle);

    var list = risikoEl('ul', 'siaga-list wilayah-list');
    fitur.forEach(function (f) {
      var props = f.properties;
      var li = risikoEl('li', 'siaga-item');
      var swatch = risikoEl('span', 'wilayah-swatch', '');
      swatch.setAttribute('aria-hidden', 'true');
      if (/^#[0-9a-f]{6}$/i.test(props.warna || '')) swatch.style.backgroundColor = props.warna;
      li.appendChild(swatch);
      var body = risikoEl('div', 'siaga-item-body');
      body.appendChild(risikoEl('strong', '', props.nama));
      body.appendChild(
        risikoEl('span', 'siaga-item-meta', T('batas.luas', { n: formatLuas(props.luas_km2) }))
      );
      li.appendChild(body);
      var btn = risikoEl('button', 'siaga-focus wilayah-focus', T('umum.lihat'));
      btn.type = 'button';
      btn.setAttribute('aria-label', T('umum.lihatDiPeta', { nama: props.nama }));
      btn.addEventListener('click', function () {
        fokusWilayah(props.id);
      });
      li.appendChild(btn);
      list.appendChild(li);
    });
    root.appendChild(list);

  }

  function loadAdministrasi() {
    fetch('data/administrasi-kendal.geojson')
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        if (
          !data ||
          data.type !== 'FeatureCollection' ||
          !Array.isArray(data.features) ||
          !data.features.length
        ) {
          throw new Error('format data administrasi tidak dikenal');
        }
        state.admin = data;
        data.features.forEach(tambahMarkerAdmin);
        ensureAdminLayers();
        applyOverlayVisibility();
        renderWilayah();
        isiPilihanKelurahan();
        segarkanBmkg();
        if (state.data) {
          renderChips();
          render();
        }
      })
      .catch(function (err) {
        console.warn('[administrasi] ' + (err.message || err));
        state.admin = null;
        renderWilayah(true);
      });
  }

  // ---------- Event ----------

  $('btnMore').addEventListener('click', function () {
    openSheet($('moreSheet'));
  });
  $('moreSheet').addEventListener('click', function (event) {
    if (event.target === event.currentTarget) closeSheet(event.currentTarget);
  });
  $('moreClose').addEventListener('click', function () {
    closeSheet($('moreSheet'));
  });
  ['btn3d', 'btnField', 'btnContrib', 'btnCamera'].forEach(function (id) {
    $(id).addEventListener('click', function () {
      closeSheet($('moreSheet'));
    });
  });
  $('btn3d').addEventListener('click', function () {
    set3D(!state.is3D);
  });
  $('btnField').addEventListener('click', function () {
    applyFieldMode(!document.documentElement.classList.contains('field-mode'));
  });
  $('btnContrib').addEventListener('click', function () {
    runAction('dialog', { button: $('btnContrib') }, function () { bukaKoreksi(); });
  });
  // Ganti bahasa memuat ulang halaman; tanya dulu bila ada isian yang belum terkirim.
  document.querySelectorAll('[data-bahasa]').forEach(function (tombol) {
    tombol.setAttribute('aria-pressed', String(tombol.dataset.bahasa === T.bahasa));
    tombol.addEventListener('click', function () {
      if (tombol.dataset.bahasa === T.bahasa) return;
      if ((lapor.kategori || koreksi.berisi) && !window.confirm(T('umum.gantiBahasa'))) return;
      if (T.pilih(tombol.dataset.bahasa)) muatUlangHalaman();
    });
  });
  $('btnCamera').addEventListener('click', function () {
    runAction('dialog', { button: $('btnCamera') }, function () { openCameraDialog(); });
  });
  $('cameraClose').addEventListener('click', function () {
    closeCameraDialog();
  });
  $('cameraDialog').addEventListener('close', function () {
    stopAllCameraPlayers();
    $('cameraList').textContent = '';
    scheduleCameraPreviewRefresh();
  });
  $('layerTerrain').addEventListener('change', function (event) {
    var checked = event.target.checked;
    runAction('terrain', { key: 'terrain' }, function () {
      if (checked) enableTerrain();
      else disableTerrain();
      return true;
    });
  });
  $('cGps').addEventListener('click', function () { pilihTitikKoreksi(true); });
  $('cPeta').addEventListener('click', function () { pilihTitikKoreksi(false); });
  $('cFas').addEventListener('click', function () {
    var buka = $('cFasPanel').hidden;
    bukaCariFasilitas(buka);
    if (buka) $('cCariFas').focus();
  });
  $('cCariFas').addEventListener('input', isiHasilFasilitas);
  $('cCariFas').addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') ev.preventDefault(); // jangan mengirim form
  });
  $('cTulis').addEventListener('click', function () {
    bukaCariFasilitas(false);
    aturLokasiKoreksi(null);
    tandaiCara('patokan');
    $('cPatokan').focus();
  });
  $('cHapusTitik').addEventListener('click', function () {
    aturLokasiKoreksi(null);
    $('cGps').focus();
  });
  $('contribForm').addEventListener('input', function () { koreksi.berisi = true; });
  $('cSalin').addEventListener('click', function () {
    closeSheet($('contribDialog'));
    bukaSalin(teksKoreksi());
  });
  $('cTutup').addEventListener('click', function () { closeSheet($('contribDialog')); });
  $('contribClose2').addEventListener('click', function () { closeSheet($('salinDialog')); });
  $('contribCopy').addEventListener('click', function () {
    var ta = $('contribText');
    var btn = $('contribCopy');
    runAction('copy', { button: btn, onError: function (err) { $('contribNote').textContent = err.message || T('salin.gagal'); } }, function () {
      var copyPromise;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        copyPromise = navigator.clipboard.writeText(ta.value).catch(function () {
          ta.select();
          if (!document.execCommand('copy')) throw new Error(T('salin.manual'));
        });
      } else {
        ta.select();
        if (!document.execCommand('copy')) throw new Error(T('salin.manual'));
        copyPromise = Promise.resolve();
      }
      return copyPromise.then(function () {
        // Status ditulis di dalam dialog agar terbaca pembaca layar.
        $('contribNote').textContent = T('salin.disalin');
      });
    });
  });
  $('contribForm').addEventListener('submit', function (event) {
    event.preventDefault();
    $('cSukses').hidden = true;
    var nama = $('cNama').value.trim();
    var patokan = $('cPatokan').value.trim();
    var titik = koreksi.lokasi;
    if (nama.length < 3) return galat('cError', T('koreksi.namaPendek'), 'cNama');
    if (!titik && !patokan) return galat('cError', T('koreksi.pilihLokasi'), 'cPatokan');
    if (patokan && patokan.length < 3) return galat('cError', T('lapor.patokanPendek'), 'cPatokan');
    var salah = $('cJenis').value === 'koreksi';
    kirimForm(UI_KOREKSI, {
      jenis: $('cJenis').value,
      judul: nama,
      kategori: $('cKategori').value,
      deskripsi: $('cKet').value.trim(),
      perubahan: salah ? $('cPerubahan').value : '',
      id_data: (salah && koreksi.idData) || (titik && titik.id) || '',
      lat: titik ? titik.lat : null,
      lon: titik ? titik.lon : null,
      location_text: patokan,
      location_method: titik ? titik.metode : 'patokan',
      accuracy_m: titik && titik.metode === 'gps' ? titik.akurasi : null,
    }, teksKoreksi, function () {
      kosongkanKoreksi();
      $('cSukses').textContent = T('koreksi.terkirim');
      $('cSukses').hidden = false;
      $('cSukses').scrollIntoView({ block: 'nearest' });
    });
  });


  $('cJenis').addEventListener('change', syncPerubahan);
  $('contribFormLink').addEventListener('click', function (event) {
    if (navigator.onLine === false) {
      event.preventDefault();
      $('contribNote').textContent = T('salin.offline');
      return;
    }
    $('contribNote').textContent = T('salin.dibuka');
  });

  $('fieldNear').addEventListener('click', function () {
    $('sort').value = 'jarak';
    state.sort = 'jarak';
    locate();
  });
  $('fieldReport').addEventListener('click', bukaLapor);
  $('btnEmergency').addEventListener('click', function () {
    openSheet($('emergencySheet'));
  });
  $('emergencyClose').addEventListener('click', function () {
    closeSheet($('emergencySheet'));
  });
  $('emergencySheet').addEventListener('click', function (event) {
    if (event.target === event.currentTarget) closeSheet(event.currentTarget);
  });
  $('btnWilayah').addEventListener('click', function () {
    renderWilayah();
    openSheet($('wilayahSheet'));
  });
  $('wilayahClose').addEventListener('click', function () {
    closeSheet($('wilayahSheet'));
  });
  $('wilayahSheet').addEventListener('click', function (event) {
    if (event.target === event.currentTarget) closeSheet(event.currentTarget);
  });
  [['btnLayers', 'layerSheet', 'layerClose']].forEach(
    function (ids) {
      $(ids[0]).addEventListener('click', function () {
        openSheet($(ids[1]));
      });
      $(ids[2]).addEventListener('click', function () {
        closeSheet($(ids[1]));
      });
      $(ids[1]).addEventListener('click', function (event) {
        if (event.target === event.currentTarget) closeSheet(event.currentTarget);
      });
    }
  );

  $('basemap').addEventListener('change', function (event) {
    setBasemap(event.target.value);
  });
  $('layerSungai').addEventListener('change', function (event) {
    state.overlays.sungai = event.target.checked;
    applyOverlayVisibility();
  });
  $('layerJalan').addEventListener('change', function (event) {
    state.overlays.jalan = event.target.checked;
    applyOverlayVisibility();
  });
  $('layerBatas').addEventListener('change', function (event) {
    state.overlays.batas = event.target.checked;
    applyOverlayVisibility();
  });
  $('layerKamera').addEventListener('change', function (event) {
    state.overlays.kamera = event.target.checked;
    applyCameraVisibility();
  });
  $('layerRisiko').addEventListener('change', function (event) {
    state.overlays.risiko = event.target.checked;
    applyOverlayVisibility();
  });
  $('layerZona').addEventListener('change', function (event) {
    state.overlays.zona = event.target.checked;
    applyOverlayVisibility();
  });
  $('layerDarurat').addEventListener('change', function (event) {
    state.overlays.darurat = event.target.checked;
    applyOverlayVisibility();
  });
  $('layerLaporan').addEventListener('change', function (event) {
    state.overlays.laporan = event.target.checked;
    applyLaporanVisibility();
  });
  $('layerAdmin').addEventListener('change', function (event) {
    state.overlays.admin = event.target.checked;
    applyOverlayVisibility();
    var wt = $('wilayahLayerToggle');
    if (wt) wt.checked = state.overlays.admin;
  });

  $('resetFilter').addEventListener('click', function () {
    if (!state.data) return;
    state.q = '';
    $('search').value = '';
    runAction('filter', {}, function () {
      state.active = new Set(allCategoryIds());
      aturKelurahan('');
      $('search').focus();
    });
  });

  $('search').addEventListener('input', function (event) {
    state.q = event.target.value;
    runAction('filter', {}, function () { render(); });
  });
  document.querySelectorAll('select[data-kelurahan]').forEach(function (sel) {
    sel.addEventListener('change', function () { aturKelurahan(sel.value); });
  });
  $('sort').addEventListener('change', function (event) {
    state.sort = event.target.value;
    if (state.sort === 'jarak' && !state.userPos) locate();
    runAction('filter', {}, function () { render(); });
  });

  function updateOnline() {
    $('offlineNote').hidden = navigator.onLine !== false;
  }
  window.addEventListener('online', updateOnline);
  window.addEventListener('online', segarkanLaporanJikaPerlu);
  window.addEventListener('offline', updateOnline);
  window.addEventListener('focus', segarkanLaporanJikaPerlu);
  document.addEventListener('visibilitychange', laporanSaatTerlihat);
  updateOnline();

  map.on('error', function (event) {
    if (!event || !event.error) return;
    catatMasalah('peta', event.error);
    if (modePeta === '3d' && !gayaPernahSiap) pesanPetaDasar();
  });

  // Fitur yang hanya ada di MapLibre disembunyikan pada peta 2D.
  if (modePeta !== '3d') {
    ['terang', 'gelap'].forEach(function (nama) {
      var opt = $('basemap').querySelector('option[value="' + nama + '"]');
      if (opt) opt.remove();
    });
    $('btn3d').hidden = true;
    $('layerTerrain').parentNode.hidden = true;
    $('mapHint').textContent =
      T('tampilan.hanya2d');
  }

  // ---------- Muat data ----------

  function loadLayers() {
    var files = {
      sungai: 'data/sungai.geojson',
      jalan: 'data/jalan-utama.geojson',
      batas: 'data/batas-perkiraan.geojson',
    };
    return Promise.all(
      Object.keys(files).map(function (key) {
        return fetch(files[key])
          .then(function (res) {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.json();
          })
          .then(function (gj) {
            state.geo[key] = gj;
          })
          .catch(function (err) {
            console.warn('[lapisan] ' + files[key] + ': ' + err.message);
          });
      })
    ).then(function () {
      ensureOverlays();
    });
  }

  loadLayers();

  function loadCameras() {
    fetch('data/kamera.json')
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        state.cameras = data && Array.isArray(data.items) ? data : { meta: {}, items: [] };
        state.cameras.items.forEach(function (item, idx) {
          addCameraMarker(item, idx);
        });
      })
      .catch(function (err) {
        console.warn('[kamera] ' + (err.message || err));
        state.cameras = { meta: {}, items: [] };
      });
  }

  loadCameras();
  loadRisiko();
  loadAdministrasi();
  mulaiLaporan();
  mulaiBmkg();

  // File opsional: kegagalannya tidak boleh menggagalkan data utama.
  function optionalJson(url) {
    return fetch(url, { cache: 'no-store' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .catch(function () { return null; });
  }

  function gabungTambahan(data, extra) {
    var ids = new Set(data.items.map(function (i) { return i.id; }));
    var kategori = new Set(data.kategori.map(function (k) { return k.id; }));
    var added = ((extra && extra.items) || []).filter(function (i) {
      var ok = i && i.id && i.nama && kategori.has(i.kategori) && !ids.has(i.id) &&
        typeof i.lat === 'number' && typeof i.lon === 'number' &&
        Math.abs(i.lat) <= 90 && Math.abs(i.lon) <= 180;
      if (ok) ids.add(i.id);
      return ok;
    });
    data.items = data.items.concat(added);
    var overture = added.filter(function (i) { return i.id.indexOf('overture/') === 0; }).length;
    return { sekolah: added.length - overture, overture: overture };
  }

  function muatFasilitas() {
    $('dataRetry').hidden = true;
    $('info').textContent = T('daftar.memuat');
    Promise.all([
      fetch('data/fasilitas.json', { cache: 'no-store' }).then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      }),
      optionalJson('data/tambahan.json'),
      optionalJson('data/verifikasi.json'),
    ])
      .then(function (results) {
        var data = results[0];
        state.jumlahTambahan = gabungTambahan(data, results[1]);
        state.verifikasi = results[2] || {};
        state.data = data;
        state.byId = new Map(
          data.items.map(function (item) {
            return [item.id, item];
          })
        );
        state.active = new Set(allCategoryIds());
        fillCategorySelect();
        renderChips();
        render();
        updateFooter();
      })
      .catch(function (err) {
        catatMasalah('fasilitas', err);
        $('info').textContent = T('daftar.gagal');
        $('dataRetry').hidden = false;
        $('footer').textContent = 'Data © OpenStreetMap contributors (ODbL 1.0).';
      });
  }

  $('dataRetry').addEventListener('click', muatFasilitas);
  muatFasilitas();

  // Pulihkan mode lapangan dari penyimpanan lokal.
  try {
    if (localStorage.getItem(FIELD_KEY) === '1') applyFieldMode(true);
  } catch (err) {
    // abaikan
  }

  // Daftarkan service worker untuk PWA/offline (butuh HTTPS atau localhost).
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function (err) {
        if (window.console && console.warn) console.warn('[sw] gagal daftar:', err.message || err);
      });
    });
  }
})();
