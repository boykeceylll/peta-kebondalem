(function () {
  'use strict';

  var CFG = window.PETA_CONFIG || {};
  // MapLibre memakai urutan [bujur, lintang] = [lon, lat].
  var CENTER_LNGLAT = [110.2056008, -6.932664]; // Pusat Kebondalem (lon, lat)
  var DEFAULT_CENTER = [-6.932664, 110.2056008]; // [lat, lon] untuk hitung jarak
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
            'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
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
      zoom: 15,
      pitch: 0,
      bearing: 0,
      maxPitch: 70,
      attributionControl: { compact: false },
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
    map = new GL.Map({ container: 'map', style: STYLES.jalan, center: CENTER_LNGLAT, zoom: 15 });
    tampilkanPesanPeta('Peta 3D tidak didukung perangkat ini. Peta 2D dipakai.', muatUlangHalaman);
    map.on('gagal', function () {
      modePeta = 'tanpa';
      document.body.classList.add('tanpa-peta');
      tampilkanPesanPeta('Peta tidak bisa dimuat. Daftar fasilitas dan laporan tetap bisa dipakai.', muatUlangHalaman);
    });
  }

  // Penanda pusat Kebondalem.
  var centerEl = document.createElement('div');
  centerEl.className = 'marker-center';
  centerEl.title = 'Pusat Kebondalem';
  new GL.Marker({ element: centerEl, anchor: 'center' })
    .setLngLat(CENTER_LNGLAT)
    .setPopup(
      new GL.Popup({ offset: 14 }).setHTML(
        '<h3>Pusat Kebondalem</h3><p>Kelurahan Kebondalem, Kecamatan Kendal</p>'
      )
    )
    .addTo(map);

  var state = {
    data: null,
    byId: new Map(),
    active: new Set(),
    q: '',
    sort: 'jarak',
    userPos: null,
    markers: new Map(),
    is3D: false,
    basemap: 'jalan',
    overlays: { sungai: true, jalan: true, batas: true, kamera: true, risiko: true, darurat: true, laporan: true, admin: false },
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
  var CAMERA_PREVIEW_ZOOM_MIN = 13;

  var $ = function (id) {
    return document.getElementById(id);
  };

  // ---------- Arsitektur interaksi terpusat ----------
  // Registry mendeskripsikan pola tiap aksi; runAction menangani lock,
  // aria-busy, live status, timeout, durasi minimum, dan cleanup.
  var ACTIONS = {
    route: { pattern: 'progress', label: 'Menghitung rute…', timeout: 20000, min: 350 },
    locate: { pattern: 'pulse', label: 'Mengambil lokasi…', timeout: 30000, min: 300 },
    map: { pattern: 'map', label: 'Memperbarui peta…', timeout: 15000, min: 250 },
    terrain: { pattern: 'map', label: 'Menyiapkan terrain…', timeout: 15000, min: 250 },
    filter: { pattern: 'skeleton', label: 'Memperbarui daftar…', timeout: 3000, min: 120 },
    dialog: { pattern: 'spinner', label: 'Menyiapkan…', timeout: 3000, min: 180 },
    copy: { pattern: 'success', label: 'Menyalin laporan…', timeout: 4000, min: 180 }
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
      ['basemap', 'layerSungai', 'layerJalan', 'layerBatas', 'layerTerrain', 'layerKamera', 'layerRisiko', 'layerDarurat', 'layerLaporan', 'layerAdmin'].forEach(function (id) {
        var control = $(id);
        if (control) {
          lockedControls.push({ element: control, disabled: control.disabled });
          control.disabled = true;
        }
      });
    }
    if (name === 'locate' || name === 'route') {
      var stages = name === 'locate'
        ? ['Meminta izin lokasi…', 'Menunggu koordinat GPS…', 'Menyiapkan urutan fasilitas…']
        : ['Menghubungi layanan rute…', 'Menyusun jalur kendaraan…', 'Menyiapkan garis rute di peta…'];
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
        reject(new Error('Waktu proses habis. Silakan coba lagi.'));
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
      else actionStatus((err && err.message) || 'Proses gagal. Coba lagi.');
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

  function distanceText(item) {
    var from = state.userPos || DEFAULT_CENTER;
    var d = haversineM(from, [item.lat, item.lon]);
    var prefix = state.userPos ? 'dari Anda' : 'dari pusat';
    var value = d >= 1000 ? (d / 1000).toFixed(1).replace('.', ',') + ' km' : Math.round(d) + ' m';
    return '± ' + value + ' ' + prefix;
  }

  // format-jam:mulai
  // Ubah opening_hours OSM (mis. "Mo-Fr 08:00-17:00") menjadi bahasa Indonesia
  // untuk tampilan saja; data/fasilitas.json tidak diubah.
  function formatJam(value) {
    var raw = String(value == null ? '' : value).trim();
    if (!raw) return '';

    var HARI = {
      Mo: 'Sen', Tu: 'Sel', We: 'Rab', Th: 'Kam',
      Fr: 'Jum', Sa: 'Sab', Su: 'Min', PH: 'Hari libur nasional',
    };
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
            if (a === 'Mo' && b === 'Su') return 'Setiap hari';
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
          return a.replace(':', '.') + '–' + b.replace(':', '.');
        }
      );
    }

    var hasil = raw
      .split(';')
      .map(function (bagian) {
        var rule = bagian.trim().replace(/\s+/g, ' ');
        if (!rule) return '';
        if (/^24\s*\/\s*7$/.test(rule)) return 'Buka 24 jam';

        var cocok = rule.match(aturanHari);
        var hari = '';
        var sisa = rule;
        if (cocok) {
          hari = hariIndonesia(cocok[1]);
          sisa = (cocok[2] || '').trim();
        }

        if (/^(off|closed)$/i.test(sisa)) return (hari ? hari + ': ' : '') + 'tutup';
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
    terverifikasi: 'Terverifikasi',
    'perlu-diperiksa': 'Perlu diperiksa',
    belum: 'Belum terverifikasi',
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
    html += '<p><b>' + esc(cat ? cat.label : item.kategori) + '</b> · ' + esc(distanceText(item)) + '</p>';
    html += '<p><span class="verif verif-' + ver.status + '">' + esc(ver.label) + '</span></p>';
    if (ver.catatan) html += '<p>' + esc(ver.catatan) + (ver.tanggal ? ' (' + esc(ver.tanggal) + ')' : '') + '</p>';
    if (item.alamat) html += '<p>' + esc(item.alamat) + '</p>';
    if (item.sumber_url && /^https:\/\//i.test(item.sumber_url)) {
      html += '<p><a href="' + esc(item.sumber_url) + '" target="_blank" rel="noopener">Sumber: ' + esc(item.sumber) + '</a></p>';
    }
    if (item.telepon) {
      var tel = String(item.telepon).replace(/[^0-9+]/g, '');
      html += '<p>Telp: <a href="tel:' + esc(tel) + '">' + esc(item.telepon) + '</a></p>';
    }
    if (item.jam) html += '<p>Jam: ' + esc(formatJam(item.jam)) + '</p>';
    if (item.website && /^https?:\/\//i.test(item.website)) {
      html += '<p><a href="' + esc(item.website) + '" target="_blank" rel="noopener">Situs web</a></p>';
    }
    html +=
      '<p><a href="https://www.openstreetmap.org/directions?to=' +
      encodeURIComponent(item.lat + ',' + item.lon) +
      '" target="_blank" rel="noopener">Rute di OpenStreetMap</a></p>';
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
    setVis(['risiko-zona-fill', 'risiko-zona-line'], showPantau);
    state.riskEntries.forEach(function (entry) {
      var tampil = entry.kategori === 'darurat' ? showDarurat : showPantau;
      entry.el.style.display = tampil ? '' : 'none';
      if (!tampil && entry.popup && entry.popup.isOpen()) entry.marker.togglePopup();
    });
    var strip = $('riskStrip');
    if (strip) strip.hidden = !(state.risiko && (showPantau || showDarurat));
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
    var zoomOk = typeof map.getZoom !== 'function' || map.getZoom() >= 11.2;
    state.adminEntries.forEach(function (entry) {
      var tampil = show && zoomOk;
      entry.el.style.display = tampil ? '' : 'none';
      if (!tampil && entry.popup && entry.popup.isOpen()) entry.marker.togglePopup();
    });
  }

  function ensureAdminLayers() {
    if (!styleReady || !state.admin) return;
    if (!map.getSource('admin-kendal')) {
      map.addSource('admin-kendal', { type: 'geojson', data: state.admin });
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
      'Peta dasar belum bisa dimuat. Periksa koneksi internet.',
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
      tampilkanPesanPeta('Peta berhenti bekerja di perangkat ini.', muatUlangHalaman);
    }, 5000);
  });
  map.on('webglcontextrestored', function () {
    clearTimeout(timerKonteks);
    if ($('mapNoticeText').textContent.indexOf('Peta berhenti') === 0) tampilkanPesanPeta('');
  });
  map.on('ubin-gagal', pesanPetaDasar);
  map.on('ubin-siap', function () {
    if ($('mapNoticeText').textContent.indexOf('Peta dasar') === 0) tampilkanPesanPeta('');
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
    $('btn3d').textContent = on ? 'Tampilan 2D' : 'Tampilan 3D';
    var hint = on
      ? 'Mode 3D aktif: bangunan tampil timbul. Geser 2 jari untuk memutar/memiringkan peta, atau gunakan kontrol kompas di kanan atas.'
      : 'Mode 2D aktif. Buka "Lainnya" lalu pilih "Tampilan 3D" untuk melihat bangunan timbul dan memiringkan peta.';
    if (on && state.basemap === 'satelit') {
      hint += ' Catatan: peta satelit tidak punya layer bangunan 3D (hanya kemiringan).';
    }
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

  function showRouteBox(text) {
    if (!window.PKMotion) return fillRouteBox(text);
    PKMotion.morph($('routeBox'), function () { fillRouteBox(text); });
  }

  function fillRouteBox(text) {
    var box = $('routeBox');
    box.textContent = '';
    var span = document.createElement('span');
    span.textContent = text;
    box.appendChild(span);
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = text.indexOf('Menghitung rute') === 0 ? 'Batalkan' : 'Hapus rute';
    btn.addEventListener('click', function () {
      if (text.indexOf('Menghitung rute') === 0 && activeActions.route && activeActions.route.controller) {
        activeActions.route.controller.abort();
        showRouteBox('Perhitungan rute dibatalkan.');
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
    var fromLabel = state.userPos ? 'lokasi Anda' : 'pusat Kebondalem';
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
    showRouteBox('Menghitung rute ke ' + item.nama + '…');
    $('routeBox').classList.add('route-loading');
    runAction('route', {
      key: 'route',
      button: routeButton && routeButton.tagName === 'BUTTON' ? routeButton : null,
      onError: function (err) {
        if (err && err.name === 'AbortError') return;
        $('routeBox').classList.remove('route-loading');
        catatMasalah('rute', err);
        showRouteBox('Rute ke ' + item.nama + ' belum bisa dihitung. Periksa koneksi internet, lalu tekan Rute lagi.');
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

        var km = (route.distance / 1000).toFixed(1).replace('.', ',');
        var menit = Math.max(1, Math.round(route.duration / 60));
        var text =
          'Rute ke ' +
          item.nama +
          ' dari ' +
          fromLabel +
          ': ± ' +
          km +
          ' km · ± ' +
          menit +
          ' menit (perkiraan kendaraan)';
        if (!state.userPos) {
          text += ' · tekan "Terdekat" di bilah bawah untuk rute dari posisi Anda';
        }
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
    $('panelGripText').textContent = buka ? 'Kembali ke peta' : 'Lihat daftar';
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
    el.style.background = cat ? cat.warna : '#666666';
    el.dataset.kategori = item.kategori;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', item.nama + ', ' + (cat ? cat.label : item.kategori));
    var popup = new GL.Popup({ offset: 14, maxWidth: '280px' }).setHTML(popupHtml(item));
    popup.on('open', function () { el.classList.add('is-selected'); selectCard(item.id); });
    popup.on('close', function () {
      el.classList.remove('is-selected');
      if (state.selectedId === item.id) selectCard(null);
    });
    return new GL.Marker({ element: el, anchor: 'center' })
      .setLngLat([item.lon, item.lat])
      .setPopup(popup);
  }

  function allCategoryIds() {
    return state.data.kategori.map(function (k) {
      return k.id;
    });
  }

  function visibleItems() {
    var q = state.q.trim().toLowerCase();
    var items = state.data.items.filter(function (item) {
      if (!state.active.has(item.kategori)) return false;
      if (!q) return true;
      var haystack = [item.nama, item.alamat || '', item.jenis || ''].join(' ').toLowerCase();
      return haystack.indexOf(q) !== -1;
    });

    var from = state.userPos || DEFAULT_CENTER;
    items.sort(function (a, b) {
      if (state.sort === 'nama') return a.nama.localeCompare(b.nama, 'id');
      if (state.sort === 'kategori') {
        var ca = categoryById(a.kategori);
        var cb = categoryById(b.kategori);
        var byCat = (ca ? ca.label : a.kategori).localeCompare(cb ? cb.label : b.kategori, 'id');
        if (byCat !== 0) return byCat;
      }
      return haversineM(from, [a.lat, a.lon]) - haversineM(from, [b.lat, b.lon]);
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
  }

  function renderChips() {
    var box = $('chips');
    // Chip dibuat ulang: pertahankan fokus keyboard dan posisi geser.
    var fokus = Array.prototype.indexOf.call(box.children, document.activeElement);
    var geser = box.scrollLeft;
    box.textContent = '';

    var allActive = state.data.kategori.every(function (k) {
      return state.active.has(k.id);
    });

    var allChip = document.createElement('button');
    allChip.type = 'button';
    allChip.className = 'chip' + (allActive ? ' active' : '');
    allChip.textContent = 'Semua (' + state.data.items.length + ')';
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
      var count = state.data.items.filter(function (i) {
        return i.kategori === cat.id;
      }).length;
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip' + (state.active.has(cat.id) ? ' active' : '');
      var dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = cat.warna;
      chip.appendChild(dot);
      chip.appendChild(document.createTextNode(cat.label + ' (' + count + ')'));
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
      var kosong = !state.q.trim() && !state.data.items.some(function (i) { return state.active.has(i.kategori); });
      empty.textContent = kosong
        ? 'Belum ada data untuk kategori ini.'
        : 'Tidak ada fasilitas yang cocok. Ubah kata kunci atau hapus filter.';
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
      var titik = document.createElement('span');
      titik.className = 'dot';
      titik.style.background = cat ? cat.warna : '#666666';
      badge.appendChild(titik);
      badge.appendChild(document.createTextNode(cat ? cat.label : item.kategori));
      head.appendChild(badge);

      var dist = document.createElement('span');
      dist.className = 'dist';
      dist.textContent = distanceText(item);
      head.appendChild(dist);
      card.appendChild(head);

      var title = document.createElement('h3');
      title.textContent = item.nama;
      card.appendChild(title);

      var ver = verifikasiOf(item);
      var status = document.createElement('p');
      var statusBadge = document.createElement('span');
      statusBadge.className = 'verif verif-' + ver.status;
      statusBadge.textContent = ver.label;
      status.appendChild(statusBadge);
      card.appendChild(status);

      if (item.alamat) {
        var addr = document.createElement('p');
        addr.textContent = item.alamat;
        card.appendChild(addr);
      }
      if (item.telepon) {
        var phone = document.createElement('p');
        phone.appendChild(document.createTextNode('Telp: '));
        var telLink = document.createElement('a');
        telLink.className = 'tel';
        telLink.href = 'tel:' + String(item.telepon).replace(/[^0-9+]/g, '');
        telLink.textContent = item.telepon;
        phone.appendChild(telLink);
        card.appendChild(phone);
      }
      if (item.jam) {
        var jam = document.createElement('p');
        jam.textContent = 'Jam: ' + formatJam(item.jam);
        card.appendChild(jam);
      }

      var actions = document.createElement('div');
      actions.className = 'actions';

      var btnRoute = document.createElement('button');
      btnRoute.type = 'button';
      btnRoute.className = 'primary';
      btnRoute.textContent = 'Rute';
      btnRoute.setAttribute('aria-label', 'Rute ke ' + item.nama);
      btnRoute.addEventListener('click', function () {
        routeTo(item);
      });
      actions.appendChild(btnRoute);

      var btnMap = document.createElement('button');
      btnMap.type = 'button';
      btnMap.className = 'perlu-peta';
      btnMap.textContent = 'Lihat peta';
      btnMap.setAttribute('aria-label', 'Lihat ' + item.nama + ' di peta');
      btnMap.addEventListener('click', function () {
        focusItem(item);
      });
      actions.appendChild(btnMap);

      var route = document.createElement('a');
      route.className = 'osm-link';
      route.href = 'https://www.openstreetmap.org/directions?to=' + encodeURIComponent(item.lat + ',' + item.lon);
      route.target = '_blank';
      route.rel = 'noopener';
      route.textContent = 'OSM';
      route.title = 'Buka rute di OpenStreetMap';
      route.setAttribute('aria-label', 'OSM: rute ke ' + item.nama + ' di OpenStreetMap, tab baru');
      actions.appendChild(route);

      var btnReport = document.createElement('button');
      btnReport.type = 'button';
      btnReport.textContent = 'Laporkan';
      btnReport.setAttribute('aria-label', 'Laporkan data ' + item.nama);
      btnReport.addEventListener('click', function () {
        openingContrib(item);
      });
      actions.appendChild(btnReport);

      card.appendChild(actions);
      list.appendChild(card);
    });
  }

  function render() {
    if (!state.data) return;
    $('resetFilter').hidden = !state.q && state.data.kategori.every(function (k) {
      return state.active.has(k.id);
    });
    var items = visibleItems();
    syncMarkers(items);
    renderList(items);
    var mode = state.userPos ? 'jarak garis lurus dari lokasi Anda' : 'jarak garis lurus dari pusat Kebondalem';
    var q = state.q.trim() ? ' · pencarian "' + state.q.trim() + '"' : '';
    $('info').textContent = items.length + ' dari ' + state.data.items.length + ' fasilitas ditampilkan · ' + mode + q;
  }

  function updateFooter() {
    var m = state.data.meta;
    var footer = $('footer');
    footer.textContent = '';
    footer.appendChild(
      document.createTextNode(
        'Data © OpenStreetMap contributors (ODbL 1.0) · diambil ' + m.diambil + ' · ' + state.data.items.length + ' fasilitas' +
          (state.jumlahTambahan ? ' (' + state.jumlahTambahan + ' dari Kemendikdasmen)' : '') + ' · '
      )
    );
    var link = document.createElement('a');
    link.href = 'https://www.openstreetmap.org/copyright';
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = 'Lisensi & atribusi';
    footer.appendChild(link);
    footer.appendChild(document.createTextNode(' · ' + m.catatan));
  }

  // ---------- Lokasi pengguna ----------

  function setLocStatus(text) {
    var note = $('locNote');
    note.textContent = text || '';
    note.hidden = !text;
  }

  function openSheet(dlg) {
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
  }

  function closeSheet(dlg) {
    if (typeof dlg.close === 'function') dlg.close();
    else dlg.removeAttribute('open');
  }

  function geoErrorMessage(err) {
    var code = err && err.code;
    if (code === 1) {
      return 'Izin lokasi ditolak. Buka ikon kunci/info situs di bilah alamat browser, izinkan Lokasi, lalu tekan Terdekat lagi.';
    }
    if (code === 2) {
      return 'Lokasi tidak tersedia. Pastikan GPS/Lokasi HP aktif dan coba lagi di area terbuka.';
    }
    if (code === 3) {
      return 'Pencarian lokasi terlalu lama. Pastikan GPS/Lokasi HP aktif lalu coba lagi.';
    }
    return (
      'Lokasi tidak bisa diambil. Pastikan GPS/Lokasi HP aktif dan izin lokasi diizinkan.'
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
      onError: function (err) { setLocStatus(err.message || 'Lokasi gagal diambil.'); }
    }, function () {
      var host = (window.location && window.location.hostname) || '';
      var isLocal = host === 'localhost' || host === '::1' || /^127\./.test(host);
      var secure =
        window.isSecureContext === true ||
        (window.location && window.location.protocol === 'https:') ||
        isLocal;
      if (!secure) {
        return Promise.reject(
          new Error('Lokasi hanya bisa diakses lewat HTTPS atau localhost. Buka situs dari alamat https://...')
        );
      }
      if (!('geolocation' in navigator)) {
        return Promise.reject(new Error('Browser ini tidak mendukung deteksi lokasi.'));
      }
      setLocStatus('Meminta izin & mencari lokasi terkini…');
      return getPosition({ enableHighAccuracy: true, timeout: 12000, maximumAge: 0 })
        .catch(function (firstErr) {
          if (firstErr && firstErr.code === 1) throw firstErr;
          setLocStatus('GPS presisi tinggi belum terkunci, mencoba perkiraan lokasi jaringan…');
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
                '<h3>Lokasi Anda</h3><p>Perkiraan akurasi ± ' + Math.round(position.coords.accuracy || 0) + ' m</p>'
              )
            )
            .addTo(map);
          map.flyTo({ center: [lon, lat], zoom: 16, duration: 800, essential: true });
          state.markers.forEach(function (marker, id) {
            var item = state.byId.get(id);
            var popup = marker.getPopup();
            if (item && popup) popup.setHTML(popupHtml(item));
          });
          $('sort').options[0].textContent = 'Terdekat dari lokasi Anda';
          var d = haversineM([lat, lon], DEFAULT_CENTER);
          setLocStatus(
            'Lokasi Anda terdeteksi (akurasi ± ' + Math.round(position.coords.accuracy || 0) + ' m), sekitar ' +
            (d >= 1000 ? (d / 1000).toFixed(1).replace('.', ',') + ' km' : Math.round(d) + ' m') +
            ' dari pusat Kebondalem. Daftar diurutkan dari lokasi Anda.'
          );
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
    document.body.classList.toggle('field-mode', on);
    $('btnField').textContent = on ? 'Keluar mode lapangan' : 'Mode lapangan';
    try {
      localStorage.setItem(FIELD_KEY, on ? '1' : '0');
    } catch (err) {
      // abaikan
    }
  }

  // ---------- Lokasi laporan: GPS, titik di peta, fasilitas, atau patokan ----------

  // Sama dengan BOUNDS_KENDAL di backend/src/index.js.
  var BATAS_LAPOR = { minLat: -6.961, maxLat: -6.878, minLon: 110.18, maxLon: 110.243 };
  // lokasi: null atau { metode, lat, lon, akurasi, id, nama }
  var formLapor = { lokasi: null, berisi: false, mengirim: false, pin: null, gps: 0 };
  var TOMBOL_CARA = { gps: 'cGps', peta: 'cPeta', fasilitas: 'cFas', patokan: 'cTulis' };

  function dalamBatasLapor(lat, lon) {
    return lat >= BATAS_LAPOR.minLat && lat <= BATAS_LAPOR.maxLat && lon >= BATAS_LAPOR.minLon && lon <= BATAS_LAPOR.maxLon;
  }

  function tandaiCara(metode) {
    Object.keys(TOMBOL_CARA).forEach(function (m) {
      $(TOMBOL_CARA[m]).setAttribute('aria-pressed', String(m === metode));
    });
    $('cPatokanLabel').textContent = metode === 'patokan' ? 'Patokan (wajib)' : 'Patokan (boleh tanpa titik di peta)';
  }

  function infoLokasi(teks) {
    $('cLokasiInfo').textContent = teks;
  }

  function aturLokasi(lokasi) {
    formLapor.lokasi = lokasi;
    formLapor.gps++; // hasil GPS yang datang terlambat diabaikan
    tandaiCara(lokasi ? lokasi.metode : '');
    $('cGeser').hidden = !lokasi || modePeta === 'tanpa';
    $('cHapusTitik').hidden = !lokasi;
    if (!lokasi) {
      infoLokasi('Belum ada titik lokasi.');
      return;
    }
    formLapor.berisi = true;
    var wilayah = cariWilayahAdmin(lokasi.lat, lokasi.lon);
    if (lokasi.metode === 'gps') {
      infoLokasi(
        'Titik dari GPS, akurasi sekitar ' + formatJarak(lokasi.akurasi) + (wilayah ? ', ' + wilayah : '') + '.' +
          (lokasi.akurasi > 50 && modePeta !== 'tanpa' ? ' Kurang tepat? Geser pin di peta.' : '')
      );
    } else if (lokasi.metode === 'fasilitas') {
      infoLokasi('Lokasi: ' + lokasi.nama + '.');
    } else {
      infoLokasi('Titik di peta sudah dipilih' + (wilayah ? ' (' + wilayah + ')' : '') + '.');
    }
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
    cocok.sort(function (a, b) { return a.nama.localeCompare(b.nama, 'id'); });
    cocok.slice(0, 6).forEach(function (item) {
      var cat = categoryById(item.kategori);
      var btn = risikoEl('button', '', '');
      btn.type = 'button';
      btn.appendChild(risikoEl('strong', '', item.nama));
      btn.appendChild(risikoEl('span', '', cat ? cat.label : item.kategori));
      btn.addEventListener('click', function () {
        if (!$('cNama').value.trim()) $('cNama').value = item.nama;
        bukaCariFasilitas(false);
        aturLokasi({ metode: 'fasilitas', lat: item.lat, lon: item.lon, id: item.id, nama: item.nama });
        $('cFas').focus();
      });
      box.appendChild(btn);
    });
    if (!cocok.length) {
      box.appendChild(risikoEl('p', 'hint', state.data
        ? 'Tidak ditemukan. Pilih titik di peta atau tulis patokan.'
        : 'Daftar fasilitas belum dimuat. Pakai cara lain.'));
    } else if (cocok.length > 6) {
      box.appendChild(risikoEl('p', 'hint', (cocok.length - 6) + ' lainnya. Ketik nama untuk mempersempit.'));
    }
  }

  function ambilGpsLaporan() {
    bukaCariFasilitas(false);
    var caraLain = ' Pakai cara lain: ' + (modePeta === 'tanpa' ? '' : 'pilih di peta, ') + 'pilih fasilitas, atau tulis patokan.';
    if (!('geolocation' in navigator) || window.isSecureContext === false) {
      infoLokasi('Lokasi HP tidak bisa dibaca di browser ini.' + caraLain);
      return;
    }
    var giliran = ++formLapor.gps;
    tandaiCara('gps');
    $('cGps').setAttribute('aria-busy', 'true');
    infoLokasi('Mencari lokasi Anda…');
    getPosition({ enableHighAccuracy: true, timeout: 12000, maximumAge: 0 })
      .catch(function (err) {
        if (err && err.code === 1) throw err;
        return getPosition({ enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 });
      })
      .then(function (pos) {
        if (giliran !== formLapor.gps) return;
        var lat = pos.coords.latitude;
        var lon = pos.coords.longitude;
        if (!dalamBatasLapor(lat, lon)) {
          aturLokasi(null);
          infoLokasi('Lokasi Anda di luar Kecamatan Kendal.' + caraLain);
          return;
        }
        aturLokasi({ metode: 'gps', lat: lat, lon: lon, akurasi: Math.round(pos.coords.accuracy || 0) });
      })
      .catch(function (err) {
        if (giliran !== formLapor.gps) return;
        catatMasalah('gps', err);
        aturLokasi(formLapor.lokasi);
        infoLokasi(
          (err && err.code === 1 ? 'Izin lokasi ditolak.' : 'Lokasi belum ditemukan. Pastikan GPS aktif.') + caraLain +
            (formLapor.lokasi ? ' Titik sebelumnya tetap dipakai.' : '')
        );
      })
      .then(function () { $('cGps').removeAttribute('aria-busy'); });
  }

  // Form ditutup sementara (isinya tetap) agar peta bisa disentuh.
  function mulaiPilihTitik() {
    if (modePeta === 'tanpa' || formLapor.pin) return;
    bukaCariFasilitas(false);
    formLapor.gps++;
    $('cGps').removeAttribute('aria-busy');
    var lama = formLapor.lokasi;
    var tengah = map.getCenter();
    var awal = lama ? [lama.lon, lama.lat] : [tengah.lng, tengah.lat];
    if (!dalamBatasLapor(awal[1], awal[0])) awal = CENTER_LNGLAT;
    closeSheet($('contribDialog'));
    document.body.classList.add('memilih-titik');
    $('pickBar').hidden = false;
    gulirKePeta();

    var el = document.createElement('div');
    el.className = 'pin-lapor';
    el.tabIndex = 0;
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', 'Pin lokasi laporan. Geser dengan jari atau tombol panah.');
    var pin = new GL.Marker({ element: el, anchor: 'center', draggable: true }).setLngLat(awal).addTo(map);
    formLapor.pin = pin;
    el.addEventListener('keydown', function (ev) {
      var arah = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[ev.key];
      if (!arah) return;
      ev.preventDefault();
      ev.stopPropagation();
      var p = pin.getLngLat();
      pin.setLngLat([p.lng + arah[0] * 0.0001, p.lat + arah[1] * 0.0001]); // sekitar 11 m
      infoPin();
    });
    pin.on('dragend', infoPin);
    map.on('click', pindahPin);
    map.easeTo({ center: awal, zoom: Math.max(map.getZoom(), 16), pitch: 0, duration: reducedMotion ? 0 : 400 });
    infoPin();
    $('pickOk').focus({ preventScroll: true });
  }

  function pindahPin(ev) {
    if (!formLapor.pin) return;
    formLapor.pin.setLngLat([ev.lngLat.lng, ev.lngLat.lat]);
    infoPin();
  }

  function infoPin() {
    var p = formLapor.pin.getLngLat();
    var sah = dalamBatasLapor(p.lat, p.lng);
    var wilayah = sah ? cariWilayahAdmin(p.lat, p.lng) : '';
    $('pickOk').disabled = !sah;
    $('pickInfo').textContent = sah
      ? 'Ketuk peta atau geser pin.' + (wilayah ? ' Titik ada di ' + wilayah + '.' : '')
      : 'Titik di luar Kecamatan Kendal. Geser pin kembali ke dalam.';
  }

  function selesaiPilihTitik(pakai) {
    var pin = formLapor.pin;
    if (!pin) return;
    var p = pin.getLngLat();
    map.off('click', pindahPin);
    pin.remove();
    formLapor.pin = null;
    document.body.classList.remove('memilih-titik');
    $('pickBar').hidden = true;
    if (pakai) {
      var lama = formLapor.lokasi;
      // Pin yang tidak digeser tetap memakai cara dan akurasi semula.
      var tetap = lama && Math.abs(lama.lat - p.lat) < 1e-6 && Math.abs(lama.lon - p.lng) < 1e-6;
      if (!tetap) aturLokasi({ metode: 'peta', lat: p.lat, lon: p.lng });
    } else {
      aturLokasi(formLapor.lokasi);
    }
    openSheet($('contribDialog'));
    $(formLapor.lokasi ? 'cGeser' : 'cPeta').focus();
  }

  // Status kirim: siap | mengirim | gagal
  function tombolKirim(status) {
    var btn = $('cKirim');
    formLapor.mengirim = status === 'mengirim';
    btn.disabled = formLapor.mengirim;
    if (formLapor.mengirim) btn.setAttribute('aria-busy', 'true');
    else btn.removeAttribute('aria-busy');
    btn.classList.toggle('is-loading', formLapor.mengirim);
    btn.textContent = formLapor.mengirim
      ? 'Mengirim…'
      : status === 'gagal' ? 'Coba lagi' : laporanApiUrl() ? 'Kirim laporan' : 'Buat laporan';
  }

  function gagalKirim(pesan) {
    $('cError').textContent = pesan;
    $('cError').hidden = false;
    $('cKirim').scrollIntoView({ block: 'nearest' }); // pesan tepat di atas tombol
  }

  // ---------- Kontribusi warga ----------

  function fillCategorySelect() {
    var sel = $('cKategori');
    sel.textContent = '';
    state.data.kategori.forEach(function (k) {
      var opt = document.createElement('option');
      opt.value = k.label;
      opt.textContent = k.label;
      sel.appendChild(opt);
    });
    var other = document.createElement('option');
    other.value = 'Lainnya';
    other.textContent = 'Lainnya';
    sel.appendChild(other);
  }

  function syncPerubahan() {
    $('cPerubahanWrap').hidden = $('cJenis').value !== 'Laporkan data salah';
  }

  function openingContrib(item) {
    var dlg = $('contribDialog');
    if (formLapor.pin) { // sedang memilih titik: kembali ke form yang sama
      selesaiPilihTitik(false);
      return;
    }
    // Isi yang belum terkirim dipertahankan, kecuali pengguna melapor untuk
    // fasilitas tertentu lewat kartunya.
    var baru = !!item || !formLapor.berisi;
    if (baru) {
      $('contribForm').reset();
      aturLokasi(null);
      bukaCariFasilitas(false);
      formLapor.berisi = false;
    }
    $('cError').hidden = true;
    $('contribResult').hidden = true;
    $('contribForm').hidden = false;
    $('cCaraLain').hidden = true;
    $('cPeta').hidden = modePeta === 'tanpa';
    tombolKirim('siap');
    if (!$('cKategori').options.length && state.data) fillCategorySelect();
    var modeNote = $('cModeNote');
    if (laporanApiUrl()) {
      modeNote.textContent =
        'Laporan dikirim ke server peta dengan status awal "baru" (belum diverifikasi), tampil sementara, lalu hilang otomatis setelah kedaluwarsa. Jangan cantumkan data pribadi; untuk darurat hubungi 112/110/113/119.';
      modeNote.hidden = false;
      resetTurnstile();
    } else {
      modeNote.textContent = '';
      modeNote.hidden = true;
    }
    $('cSukses').hidden = true;
    $('cSukses').textContent = '';
    if (item) {
      var cat = categoryById(item.kategori);
      $('cJenis').value = 'Laporkan data salah';
      $('cNama').value = item.nama;
      $('cKategori').value = cat ? cat.label : 'Lainnya';
      $('cKategori').dataset.id = item.id;
      aturLokasi({ metode: 'fasilitas', lat: item.lat, lon: item.lon, id: item.id, nama: item.nama });
    } else if (baru) {
      delete $('cKategori').dataset.id;
    }
    syncPerubahan();
    openSheet(dlg);
    siapkanTurnstile();
  }

  function buildReport() {
    var jenis = $('cJenis').value;
    var nama = $('cNama').value.trim();
    var kategori = $('cKategori').value;
    var titik = formLapor.lokasi;
    var lat = titik ? titik.lat.toFixed(5) : '';
    var lon = titik ? titik.lon.toFixed(5) : '';
    var patokan = $('cPatokan').value.trim();
    var ket = $('cKet').value.trim();

    var lines = [
      '[' + jenis + ']',
      'Nama: ' + nama,
      'Kategori: ' + kategori,
    ];
    if (jenis === 'Laporkan data salah') lines.push('Jenis perubahan: ' + $('cPerubahan').value);
    if ($('cKategori').dataset.id) lines.push('ID data: ' + $('cKategori').dataset.id);
    if (lat && lon) {
      lines.push('Koordinat: ' + lat + ', ' + lon);
      lines.push(
        'Peta: https://www.openstreetmap.org/?mlat=' +
          encodeURIComponent(lat) +
          '&mlon=' +
          encodeURIComponent(lon) +
          '#map=18/' +
          encodeURIComponent(lat) +
          '/' +
          encodeURIComponent(lon)
      );
    }
    if (patokan) lines.push('Patokan: ' + patokan);
    if (ket) lines.push('Keterangan: ' + ket);
    return { text: lines.join('\n'), jenis: jenis, nama: nama, lat: lat, lon: lon };
  }

  function configureContribLinks(report) {
    var gh = $('contribGithub');
    if (CFG.githubRepo) {
      var title = '[' + report.jenis + '] ' + report.nama;
      gh.href =
        'https://github.com/' +
        CFG.githubRepo +
        '/issues/new?labels=data&title=' +
        encodeURIComponent(title) +
        '&body=' +
        encodeURIComponent(report.text + '\n\nDikirim dari peta Kebondalem.');
      gh.hidden = false;
    } else {
      gh.hidden = true;
    }

    var mail = $('contribMail');
    if (CFG.kontakEmail) {
      mail.href =
        'mailto:' +
        CFG.kontakEmail +
        '?subject=' +
        encodeURIComponent('[' + report.jenis + '] ' + report.nama) +
        '&body=' +
        encodeURIComponent(report.text);
      mail.hidden = false;
    } else {
      mail.hidden = true;
    }

    var formLink = $('contribFormLink');
    var formUrl = googleFormUrl();
    if (formUrl) {
      formLink.href = formUrl;
      formLink.hidden = false;
    } else {
      formLink.hidden = true;
    }

    $('contribNote').textContent = formUrl
      ? 'Salin laporan, buka formulir, tempel, lalu tekan Kirim di formulir. Laporan belum terkirim sebelum itu.'
      : gh.hidden && mail.hidden
        ? 'Layanan laporan belum diaktifkan. Salin laporan lalu sampaikan sendiri ke pengelola peta.'
        : 'Google Form belum diaktifkan. Pakai tombol lain atau salin laporan. Laporan belum terkirim sebelum Anda mengirimnya.';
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
    el.title = item.nama ? item.nama + ' — klik untuk menonton' : 'Kamera publik — klik untuk menonton';
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', 'Kamera publik: ' + (item.nama || 'tanpa nama') + '. Klik untuk menonton langsung.');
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
    var group = {
      marker: marker,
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
    if (item.jenis === 'gambar') return 'Lihat gambar';
    if (item.jenis === 'snapshot') return 'Tonton snapshot';
    return 'Tonton siaran';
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
          reject(new Error('Pustaka pemutar HLS tidak tersedia.'));
        }
      };
      script.onerror = function () {
        hlsPromise = null;
        reject(new Error('Gagal memuat pustaka pemutar HLS. Periksa koneksi internet.'));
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
        fail('URL YouTube tidak valid (harus https).');
        return;
      }
      var ifr = document.createElement('iframe');
      ifr.className = 'camera-embed';
      ifr.src = 'https://www.youtube-nocookie.com/embed/' + vid + '?rel=0';
      ifr.loading = 'lazy';
      ifr.allowFullscreen = true;
      ifr.referrerPolicy = 'no-referrer';
      ifr.title = item.nama || 'Kamera publik';
      stage.appendChild(ifr);
      cleanup = function () {
        ifr.src = 'about:blank';
      };
      cameraPlayers.set(idx, stop);
      return;
    }

    if (item.jenis === 'gambar') {
      if (!isHttpsUrl(url)) {
        fail('URL gambar tidak valid (harus https).');
        return;
      }
      var img = document.createElement('img');
      img.className = 'camera-embed';
      img.src = url;
      img.alt = item.nama || 'Kamera publik';
      img.referrerPolicy = 'no-referrer';
      img.onerror = function () {
        failAndReset('Gambar kamera tidak dapat dimuat. Coba lagi nanti atau buka halaman resmi.');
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
        fail('URL snapshot tidak valid (harus https).');
        return;
      }
      var snap = document.createElement('img');
      snap.className = 'camera-embed';
      snap.alt = item.nama || 'Kamera publik';
      snap.referrerPolicy = 'no-referrer';
      var snapStatus = cameraMessage(stage, 'Memuat snapshot terbaru…', false);
      stage.appendChild(snap);
      var refreshSnap = function () {
        snap.src = url + (url.indexOf('?') === -1 ? '?' : '&') + 't=' + Date.now();
      };
      snap.onload = function () {
        if (!stopped && snapStatus && snapStatus.parentNode) snapStatus.parentNode.removeChild(snapStatus);
      };
      snap.onerror = function () {
        fail('Snapshot kamera tidak dapat dimuat. Coba lagi nanti atau buka halaman resmi.');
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
        fail('URL stream MJPEG tidak valid (harus https).');
        return;
      }
      var mjpeg = document.createElement('img');
      mjpeg.className = 'camera-embed';
      mjpeg.alt = item.nama || 'Kamera publik';
      mjpeg.referrerPolicy = 'no-referrer';
      cameraMessage(stage, 'Menghubungkan siaran langsung MJPEG…', false);
      mjpeg.onerror = function () {
        failAndReset('Siaran langsung tidak tersedia saat ini. Coba lagi nanti atau buka halaman resmi.');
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
        fail('URL stream HLS tidak valid (harus https).');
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
      var hlsStatus = cameraMessage(stage, 'Memuat siaran langsung HLS…', false);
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
        showFail('Siaran langsung tidak tersedia saat ini. Coba lagi nanti atau buka halaman resmi.');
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
                'Siaran langsung tidak tersedia saat ini (stream mungkin sedang offline). Coba lagi nanti atau buka halaman resmi.'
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
            showFail('Browser ini belum mendukung pemutar HLS. Buka halaman resmi untuk menonton.');
          }
        })
        .catch(function (err) {
          if (stopped) return;
          showFail((err && err.message ? err.message : 'Pustaka HLS gagal dimuat.') + ' Coba lagi.');
        });
      return;
    }

    fail('Jenis kamera tidak didukung.');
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
    if (cameraPlayers.has(idx)) btn.textContent = 'Hentikan';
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
      entry.badgeTextEl.textContent = state === 'offline' ? 'OFFLINE' : entry.badgeText;
    }
  }

  function startCameraLightPreview(entry) {
    var item = entry.item;
    var url = item.url || '';
    stopCameraPreviewMedia(entry);
    entry.badgeText = item.jenis === 'snapshot' ? 'SNAPSHOT' : 'FOTO';
    if (!isHttpsUrl(url) || (item.jenis !== 'snapshot' && item.jenis !== 'gambar')) {
      entry.mode = 'placeholder';
      setCameraCardState(entry, 'idle', 'Tidak tersedia');
      return;
    }
    entry.mode = 'light';
    var img = document.createElement('img');
    img.className = 'camera-card-img';
    img.alt = item.nama || 'Kamera publik';
    img.referrerPolicy = 'no-referrer';
    img.draggable = false;
    entry.media.appendChild(img);
    entry.mediaEl = img;
    setCameraCardState(entry, 'loading', item.jenis === 'snapshot' ? 'Memuat snapshot…' : 'Memuat gambar…');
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
      setCameraCardState(entry, 'offline', 'Gambar tidak tersedia');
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
    entry.badgeText = 'LIVE';
    if (!isHttpsUrl(url)) {
      entry.mode = 'placeholder';
      setCameraCardState(entry, 'idle', 'Tautan tidak valid');
      return;
    }
    entry.mode = 'live';
    if (item.jenis === 'mjpeg') {
      var img = document.createElement('img');
      img.className = 'camera-card-img';
      img.alt = item.nama || 'Kamera publik';
      img.referrerPolicy = 'no-referrer';
      img.draggable = false;
      entry.media.appendChild(img);
      entry.mediaEl = img;
      setCameraCardState(entry, 'loading', 'Menghubungkan…');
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
        setCameraCardState(entry, 'offline', 'Siaran tidak tersedia');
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
    setCameraCardState(entry, 'loading', 'Menghubungkan…');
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
      setCameraCardState(entry, 'offline', 'Siaran tidak tersedia');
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
    var name = entry.item.nama || 'Kamera publik';
    el.title = name + ' — klik untuk membuka';
    el.setAttribute('aria-label', 'Pratinjau kamera publik: ' + name + '. Klik untuk membuka pemutar.');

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
    openTag.textContent = 'Buka';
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
    if (modePeta !== '3d' || map.getZoom() < CAMERA_PREVIEW_ZOOM_MIN) return [];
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
          setCameraCardPlaceholder(entry, 'Tonton siaran', 'CCTV');
        }
      } else if (jenis === 'youtube') {
        if (entry.mode !== 'placeholder') setCameraCardPlaceholder(entry, 'Buka siaran', 'VIDEO');
      } else if (entry.mode !== 'placeholder') {
        setCameraCardPlaceholder(entry, 'Buka halaman', 'CCTV');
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
      empty.textContent = 'Data kamera tidak tersedia.';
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
      label.textContent = entries.length + ' kamera di titik ini — pilih siaran:';
      root.appendChild(label);
      tabs = document.createElement('div');
      tabs.className = 'camera-popup-tabs';
      tabs.setAttribute('role', 'group');
      tabs.setAttribute('aria-label', 'Pilih kamera di titik ini');
      entries.forEach(function (entry) {
        var tab = document.createElement('button');
        tab.type = 'button';
        tab.textContent = entry.item.nama || 'Kamera';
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
      title.textContent = entry.item.nama || 'Kamera publik';
      meta.textContent =
        (entry.item.area ? entry.item.area : '') +
        (entry.item.pengelola ? (entry.item.area ? ' · ' : '') + entry.item.pengelola : '');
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
        link.textContent = 'Buka halaman resmi';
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
        cameraMessage(stage, 'Kamera ini hanya tersedia melalui tautan halaman resmi.', false);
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
      var area = item.area || 'Lainnya';
      counts[area] = (counts[area] || 0) + 1;
    });
    if (cameraArea !== 'semua' && !counts[cameraArea]) cameraArea = 'semua';
    var areas = Object.keys(counts);
    var list = [{ id: 'semua', label: 'Semua', count: items.length }].concat(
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
    var dlg = $('cameraDialog');
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
  }

  function closeCameraDialog() {
    stopAllCameraPlayers();
    $('cameraList').textContent = '';
    $('cameraDialog').close();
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
        'Belum ada kamera publik resmi yang terdaftar untuk wilayah ini. Tambahkan kamera milik desa/instansi yang resmi dipublikasikan (dengan izin) ke data/kamera.json.';
      list.appendChild(p);
      return;
    }
    if (info) {
      info.textContent =
        'Klik kartu pratinjau/penanda kamera di peta untuk langsung menonton (kartu muncul saat zoom ≥ 13). Atau pilih wilayah lalu tekan "Tonton siaran" (butuh internet; hanya satu stream dimuat per tombol).';
    }
    var filtered = [];
    items.forEach(function (item, idx) {
      if (cameraArea === 'semua' || (item.area || 'Lainnya') === cameraArea) {
        filtered.push({ item: item, idx: idx });
      }
    });

    filtered.forEach(function (entry) {
      var item = entry.item;
      var idx = entry.idx;
      var card = document.createElement('div');
      card.className = 'camera-item';

      var title = document.createElement('h3');
      title.textContent = item.nama || 'Kamera publik';
      card.appendChild(title);

      var meta = document.createElement('p');
      meta.textContent =
        (item.area ? item.area : '') +
        (item.pengelola ? (item.area ? ' · ' : '') + 'Pengelola: ' + item.pengelola : '');
      if (meta.textContent) card.appendChild(meta);

      if (item.izin) {
        var izin = document.createElement('p');
        izin.className = 'camera-source';
        izin.textContent = item.izin;
        card.appendChild(izin);
      }
      if (item.catatan) {
        var note = document.createElement('p');
        note.className = 'camera-note';
        note.textContent = item.catatan;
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
        btnMap2.textContent = 'Lihat di peta';
        btnMap2.addEventListener('click', function () {
          stopAllCameraPlayers();
          $('cameraList').textContent = '';
          $('cameraDialog').close();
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
        link.textContent = 'Buka halaman resmi';
        actions.appendChild(link);
      }

      if (actions.childNodes.length) card.appendChild(actions);
      list.appendChild(card);
    });
  }

  // ---------- Kebondalem Siaga: peta risiko dasar statis (Fase 1) ----------
  // Data statis dari data/risiko.json (dibangun skrip/buat-risiko.mjs):
  // profil risiko InaRISK BNPB + titik pantau/fasilitas darurat OpenStreetMap.
  // Bukan kondisi terkini, bukan peringatan dini, bukan pengganti layanan darurat.
  var RISIKO_JENIS = {
    banjir: { kode: 'B', kelas: 'banjir', label: 'Titik pantau genangan' },
    simpang: { kode: 'S', kelas: 'simpang', label: 'Simpang lampu merah' },
    darurat: { kode: '+', kelas: 'darurat', label: 'Fasilitas darurat' },
  };

  function risikoInfo(t) {
    return RISIKO_JENIS[t && t.kategori] || { kode: '?', kelas: 'lain', label: 'Data risiko statis' };
  }

  function formatAngka(n) {
    if (typeof n !== 'number' || !isFinite(n)) return '-';
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  function formatIndeks(n) {
    if (typeof n !== 'number' || !isFinite(n)) return '-';
    return n.toFixed(4).replace('.', ',');
  }

  function formatJarak(m) {
    if (typeof m !== 'number' || !isFinite(m)) return '-';
    return m >= 1000 ? (m / 1000).toFixed(1).replace('.', ',') + ' km' : Math.round(m) + ' m';
  }

  function formatTanggalIso(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return String(iso || '');
    var bulan = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    return parseInt(m[3], 10) + ' ' + (bulan[parseInt(m[2], 10) - 1] || m[2]) + ' ' + m[1];
  }

  function risikoEl(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function buatPopupRisiko(t, info) {
    var box = document.createElement('div');
    box.appendChild(risikoEl('h3', '', t.nama || info.label));

    var kategori = risikoEl('p', '', '');
    kategori.appendChild(risikoEl('strong', '', info.label));
    if (typeof t.lat === 'number' && typeof t.lon === 'number') {
      kategori.appendChild(
        document.createTextNode(
          ' · ± ' + formatJarak(haversineM(DEFAULT_CENTER, [t.lat, t.lon])) + ' dari pusat'
        )
      );
    }
    box.appendChild(kategori);

    if (t.jenis || t.alamat) {
      box.appendChild(risikoEl('p', '', [t.jenis, t.alamat].filter(Boolean).join(' · ')));
    }
    if (t.keterangan) box.appendChild(risikoEl('p', '', t.keterangan));
    if (t.telepon) {
      var telP = risikoEl('p', '', 'Telepon: ');
      var telLink = risikoEl('a', '', t.telepon);
      telLink.href = 'tel:' + String(t.telepon).replace(/[^0-9+]/g, '');
      telP.appendChild(telLink);
      box.appendChild(telP);
    }
    var tanggal = state.risiko && state.risiko.meta ? state.risiko.meta.diperbarui : '';
    box.appendChild(
      risikoEl(
        'p',
        'risk-popup-meta',
        'Sumber: ' + (t.sumber || 'OpenStreetMap') + ' · data statis' +
          (tanggal ? ' ' + formatTanggalIso(tanggal) : '')
      )
    );
    if (t.catatan) box.appendChild(risikoEl('p', 'risk-popup-note', t.catatan));
    box.appendChild(
      risikoEl(
        'p',
        'risk-popup-note',
        'Bukan kondisi terkini. Darurat: 112 (nasional) / 110 / 113 / 119.'
      )
    );
    return box;
  }

  function tambahMarkerRisiko(t) {
    if (!t || typeof t.lat !== 'number' || typeof t.lon !== 'number') return;
    var info = risikoInfo(t);
    var el = document.createElement('div');
    el.className = 'marker-risiko marker-risiko-' + info.kelas;
    el.textContent = info.kode;
    el.title = (t.nama || info.label) + ' (data statis)';
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.setAttribute(
      'aria-label',
      (t.nama || info.label) + ' — ' + info.label + ', data statis. Buka keterangan.'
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
    closeSheet($('siagaSheet'));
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
      'Menampilkan ' + (t.nama || entry.info.label) + ' di peta. Data statis, bukan kondisi terkini.'
    );
  }

  function renderSiaga(gagal) {
    var root = $('siagaContent');
    if (!root) return;
    root.textContent = '';
    var data = state.risiko;
    if (!data || !data.meta) {
      root.appendChild(
        risikoEl(
          'p',
          'hint',
          gagal
            ? 'Gagal memuat data risiko dasar. Data ini statis dan tersimpan di situs; muat ulang halaman saat online. Untuk darurat tetap hubungi 112/110/113/119.'
            : 'Memuat data risiko dasar…'
        )
      );
      return;
    }
    var meta = data.meta || {};
    var profil = data.profil || {};
    var titik = (data.titik || []).filter(function (t) {
      return t && typeof t.lat === 'number' && typeof t.lon === 'number';
    });
    var tanggal = formatTanggalIso(meta.diperbarui);

    var tags = risikoEl('div', 'siaga-tags');
    tags.appendChild(risikoEl('span', 'siaga-tag siaga-tag-warn', 'Data statis'));
    tags.appendChild(risikoEl('span', 'siaga-tag', 'Bukan kondisi terkini'));
    tags.appendChild(risikoEl('span', 'siaga-tag', 'Perkiraan / indikatif'));
    root.appendChild(tags);

    var alertBox = risikoEl('div', 'siaga-alert');
    alertBox.setAttribute('role', 'note');
    alertBox.appendChild(risikoEl('strong', '', 'Bukan pengganti layanan darurat.'));
    alertBox.appendChild(
      document.createTextNode(
        ' Data ini statis dan indikatif: bukan peringatan dini atau kondisi terkini. ' +
          'Jika terjadi darurat, hubungi 112 (nasional), 110 (polisi), 113 (pemadam kebakaran), ' +
          'atau 119 (ambulans), sebutkan lokasi Anda, dan jangan mendekati lokasi bahaya.'
      )
    );
    root.appendChild(alertBox);

    var secProfil = risikoEl('section', 'siaga-section');
    secProfil.appendChild(risikoEl('h3', '', 'Profil risiko Kabupaten Kendal'));
    secProfil.appendChild(
      risikoEl(
        'p',
        'siaga-source',
        'Sumber: ' + (profil.sumber || 'InaRISK BNPB') + ', data tahun ' +
          (profil.tahun || '-') + ' (data dasar diperbarui ' + (tanggal || '-') + ').'
      )
    );

    var banjirJiwa = null;
    (profil.terpapar || []).forEach(function (row) {
      if (row && String(row.nama || '').toLowerCase() === 'banjir') banjirJiwa = row.jiwa;
    });
    var stats = risikoEl('div', 'siaga-stats');
    function tambahStat(nilai, label, catatan) {
      var box = risikoEl('div', 'siaga-stat');
      box.appendChild(risikoEl('strong', '', nilai));
      box.appendChild(risikoEl('span', '', label));
      if (catatan) box.appendChild(risikoEl('small', '', catatan));
      stats.appendChild(box);
    }
    tambahStat(
      formatIndeks(profil.indeks_risiko),
      'Indeks risiko',
      'Kategori ' + (profil.kategori || '-') +
        ' (ambang InaRISK: <0,4 rendah; 0,4–0,8 sedang; ≥0,8 tinggi)'
    );
    tambahStat(
      formatAngka(banjirJiwa),
      'Jiwa terpapar banjir',
      'dari ' + formatAngka(profil.penduduk) + ' penduduk Kab. Kendal'
    );
    tambahStat(
      formatAngka(profil.rumah_risiko_tinggi_banjir),
      'Rumah di daerah risiko tinggi banjir',
      'angka tingkat kabupaten (InaRISK)'
    );
    secProfil.appendChild(stats);
    if (profil.metode_kategori) {
      secProfil.appendChild(risikoEl('p', 'siaga-note', profil.metode_kategori));
    }

    if (profil.terpapar && profil.terpapar.length) {
      var det = risikoEl('details', 'siaga-details');
      det.appendChild(
        risikoEl('summary', '', 'Rincian jiwa terpapar per jenis bahaya (InaRISK)')
      );
      var ulRinci = document.createElement('ul');
      profil.terpapar.forEach(function (row) {
        ulRinci.appendChild(
          risikoEl('li', '', (row.nama || '-') + ': ' + formatAngka(row.jiwa) + ' jiwa')
        );
      });
      det.appendChild(ulRinci);
      secProfil.appendChild(det);
    }
    var linkSumber = risikoEl('p', 'siaga-source');
    linkSumber.appendChild(document.createTextNode('Sumber resmi: '));
    var linkInarisk = risikoEl('a', '', 'InaRISK BNPB');
    linkInarisk.href = 'https://inarisk.bnpb.go.id/';
    linkInarisk.target = '_blank';
    linkInarisk.rel = 'noopener';
    linkSumber.appendChild(linkInarisk);
    linkSumber.appendChild(document.createTextNode(' · angka profil bersifat statis.'));
    secProfil.appendChild(linkSumber);
    root.appendChild(secProfil);

    var secLegenda = risikoEl('section', 'siaga-section');
    secLegenda.appendChild(risikoEl('h3', '', 'Legenda lapisan risiko'));
    var ulLegenda = risikoEl('ul', 'siaga-legend');
    function legendaItem(sampel, judul, isi) {
      var li = risikoEl('li', '');
      var icon = risikoEl('span', sampel, '');
      icon.setAttribute('aria-hidden', 'true');
      li.appendChild(icon);
      var span = risikoEl('span', '', '');
      span.appendChild(risikoEl('strong', '', judul));
      span.appendChild(document.createTextNode(' — ' + isi));
      li.appendChild(span);
      ulLegenda.appendChild(li);
    }
    legendaItem('legend-area', 'Zona pantau genangan (radius 150 m)',
      'lingkaran indikatif di sekitar perlintasan jalan utama × perairan/saluran, bukan delineasi rendaman resmi.');
    legendaItem('legend-dot legend-dot-banjir', 'Titik pantau genangan (B)',
      'perlintasan jalan utama dengan saluran/sungai (OpenStreetMap).');
    legendaItem('legend-dot legend-dot-simpang', 'Simpang lampu merah (S)',
      'node lampu lalu lintas OpenStreetMap; titik pantau macet/kecelakaan, belum ada data kejadian.');
    legendaItem('legend-dot legend-dot-darurat', 'Fasilitas darurat (+)',
      'RS, Polres, PMI dari OpenStreetMap; daftar belum lengkap.');
    secLegenda.appendChild(ulLegenda);
    if (meta.metode_zona_banjir) {
      secLegenda.appendChild(risikoEl('p', 'siaga-note', meta.metode_zona_banjir));
    }
    if (meta.keterbatasan) {
      secLegenda.appendChild(risikoEl('p', 'siaga-note', meta.keterbatasan));
    }
    root.appendChild(secLegenda);

    var urut = titik.slice().sort(function (a, b) {
      return (
        haversineM(DEFAULT_CENTER, [a.lat, a.lon]) -
        haversineM(DEFAULT_CENTER, [b.lat, b.lon])
      );
    });
    var secList = risikoEl('section', 'siaga-section');
    secList.appendChild(risikoEl('h3', '', 'Titik pantau & fasilitas darurat (' + urut.length + ')'));
    secList.appendChild(
      risikoEl('p', 'siaga-source', 'Urut dari pusat Kebondalem. Tekan "Lihat" untuk membuka di peta.')
    );
    var list = risikoEl('ul', 'siaga-list');
    urut.forEach(function (t) {
      var info = risikoInfo(t);
      var li = risikoEl('li', 'siaga-item');
      var icon = risikoEl('span', 'legend-dot legend-dot-' + info.kelas, info.kode);
      icon.setAttribute('aria-hidden', 'true');
      li.appendChild(icon);
      var body = risikoEl('div', 'siaga-item-body');
      body.appendChild(risikoEl('strong', '', t.nama || info.label));
      var jarak = haversineM(DEFAULT_CENTER, [t.lat, t.lon]);
      var sub = info.label + (t.jenis ? ' · ' + t.jenis : '') + ' · ± ' + formatJarak(jarak) + ' dari pusat';
      body.appendChild(risikoEl('span', 'siaga-item-meta', sub));
      li.appendChild(body);
      var btn = risikoEl('button', 'siaga-focus', 'Lihat');
      btn.type = 'button';
      btn.setAttribute('aria-label', 'Lihat ' + (t.nama || info.label) + ' di peta');
      btn.addEventListener('click', function () {
        fokusRisiko(t.id);
      });
      li.appendChild(btn);
      list.appendChild(li);
    });
    secList.appendChild(list);
    root.appendChild(secList);

    var secSumber = risikoEl('section', 'siaga-section siaga-foot');
    secSumber.appendChild(risikoEl('h3', '', 'Sumber & catatan'));
    if (meta.peringatan) secSumber.appendChild(risikoEl('p', 'siaga-note', meta.peringatan));
    var catatan = [];
    if (tanggal) catatan.push('Data dasar diperbarui ' + tanggal + '.');
    if (meta.catatan_insiden) catatan.push(meta.catatan_insiden);
    if (catatan.length) secSumber.appendChild(risikoEl('p', 'siaga-note', catatan.join(' ')));
    var ulSumber = risikoEl('ul', 'siaga-legend');
    (meta.sumber || []).forEach(function (src) {
      var li = risikoEl('li', '');
      li.appendChild(risikoEl('span', '', '•'));
      var span = risikoEl('span', '', '');
      if (src.url && /^https:\/\//i.test(src.url)) {
        var a = risikoEl('a', '', src.nama || src.url);
        a.href = src.url;
        a.target = '_blank';
        a.rel = 'noopener';
        span.appendChild(a);
      } else {
        span.textContent = src.nama || '';
      }
      li.appendChild(span);
      ulSumber.appendChild(li);
    });
    if (ulSumber.childNodes.length) secSumber.appendChild(ulSumber);
    root.appendChild(secSumber);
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

  function labelJenisLaporan(jenis) {
    return jenis === 'koreksi' ? 'Laporan data salah' : 'Usul fasilitas baru';
  }

  function labelStatusLaporan(status) {
    return status === 'terverifikasi' ? 'Laporan warga · terverifikasi admin' : 'Laporan warga · belum diverifikasi';
  }

  function formatWaktuIso(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var bulan = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    function dua(n) {
      return n < 10 ? '0' + n : String(n);
    }
    return (
      d.getDate() + ' ' + bulan[d.getMonth()] + ' ' + d.getFullYear() + ', ' + dua(d.getHours()) + '.' + dua(d.getMinutes())
    );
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
      jenis: raw.jenis === 'koreksi' ? 'koreksi' : 'usul',
      judul: teks(raw.judul, 120) || 'Laporan warga',
      kategori: teks(raw.kategori, 60),
      deskripsi: teks(raw.deskripsi, 600),
      perubahan: teks(raw.perubahan, 80),
      lat: adaTitik ? raw.lat : null,
      lon: adaTitik ? raw.lon : null,
      patokan: patokan,
      metode: teks(raw.location_method, 20),
      akurasi: typeof raw.accuracy_m === 'number' && isFinite(raw.accuracy_m) ? raw.accuracy_m : null,
      wilayah: teks(raw.wilayah, 40) || (adaTitik ? 'Kecamatan Kendal' : ''),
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
  }

  function buatPopupLaporan(item) {
    var box = risikoEl('div', 'laporan-popup-body');
    box.appendChild(risikoEl('h3', '', item.judul));
    box.appendChild(
      risikoEl(
        'span',
        'laporan-badge ' + (item.status === 'terverifikasi' ? 'laporan-badge-ok' : 'laporan-badge-baru'),
        labelStatusLaporan(item.status)
      )
    );
    box.appendChild(
      risikoEl('p', 'laporan-jenis', labelJenisLaporan(item.jenis) + (item.kategori ? ' · ' + item.kategori : ''))
    );
    if (item.perubahan) box.appendChild(risikoEl('p', 'laporan-jenis', 'Jenis perubahan: ' + item.perubahan));
    if (item.deskripsi) box.appendChild(risikoEl('p', 'laporan-deskripsi', item.deskripsi));
    if (item.patokan) box.appendChild(risikoEl('p', 'laporan-jenis', 'Patokan: ' + item.patokan));
    if (item.metode === 'gps' && item.akurasi !== null) {
      box.appendChild(risikoEl('p', 'risk-popup-meta', 'Titik dari GPS pelapor, akurasi sekitar ' + formatJarak(item.akurasi) + '.'));
    }
    if (punyaTitik(item)) {
      box.appendChild(
        risikoEl(
          'p',
          'risk-popup-meta',
          'Koordinat: ' + item.lat.toFixed(5) + ', ' + item.lon.toFixed(5) +
            ' · ± ' + formatJarak(haversineM(DEFAULT_CENTER, [item.lat, item.lon])) + ' dari pusat' +
            (item.wilayah ? ' · ' + item.wilayah : '')
        )
      );
    }
    var waktu = formatWaktuIso(item.created_at);
    var kedaluwarsa = formatWaktuIso(item.expires_at);
    box.appendChild(
      risikoEl(
        'p',
        'risk-popup-meta',
        'Dilaporkan: ' + (waktu || item.created_at || '-') + (kedaluwarsa ? ' · Berlaku sampai: ' + kedaluwarsa : '')
      )
    );
    box.appendChild(
      risikoEl(
        'p',
        'risk-popup-meta',
        item.status === 'terverifikasi'
          ? 'Sumber: laporan warga (sudah diverifikasi admin).'
          : 'Sumber: laporan warga (belum diverifikasi; belum tentu benar).'
      )
    );
    box.appendChild(
      risikoEl(
        'p',
        'risk-popup-note',
        'Bukan layanan darurat dan bukan peringatan resmi. Jangan mendekati lokasi bahaya. Darurat: 112 (nasional) / 110 / 113 / 119.'
      )
    );
    return box;
  }

  function buatMarkerLaporan(item) {
    var terverifikasi = item.status === 'terverifikasi';
    var el = document.createElement('div');
    el.className = 'marker-laporan ' + (terverifikasi ? 'marker-laporan-terverifikasi' : 'marker-laporan-baru');
    el.title =
      'Laporan warga (' + (terverifikasi ? 'terverifikasi admin' : 'belum diverifikasi') + '): ' + item.judul;
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.setAttribute(
      'aria-label',
      'Laporan warga: ' + item.judul + ', ' + (terverifikasi ? 'terverifikasi admin' : 'belum diverifikasi') +
        '. Buka keterangan.'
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
    closeSheet($('siagaSheet'));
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
      'Menampilkan laporan warga: ' + d.judul + ' (' +
        (d.status === 'terverifikasi' ? 'terverifikasi admin' : 'belum diverifikasi') + ').'
    );
  }

  function renderSiagaLaporan() {
    var root = $('siagaLaporan');
    if (!root) return;
    root.textContent = '';
    var aktif = laporanAktif();
    var sec = risikoEl('div', 'siaga-section laporan-section');
    sec.appendChild(risikoEl('h3', '', 'Laporan warga terbaru' + (aktif.length ? ' (' + aktif.length + ')' : '')));
    if (!laporanApiUrl()) {
      sec.appendChild(
        risikoEl(
          'p',
          'siaga-note',
          'Laporan warga near-realtime belum diaktifkan: isi laporanApiUrl di config.js. Sementara itu gunakan tombol Laporkan untuk mengirim lewat jalur yang tersedia.'
        )
      );
      root.appendChild(sec);
      return;
    }
    var info;
    if (state.laporanGagal) {
      info = 'Gagal memperbarui dari server; menampilkan data terakhir yang belum kedaluwarsa.';
    } else if (state.laporanLastFetch) {
      info =
        'Diperbarui ' + formatWaktuIso(new Date(state.laporanLastFetch).toISOString()) +
        ' · otomatis tiap 25 detik saat tab terlihat.';
    } else {
      info = 'Memuat laporan warga…';
    }
    sec.appendChild(risikoEl('p', 'siaga-note', info));
    sec.appendChild(
      risikoEl(
        'p',
        'laporan-disclaimer',
        'Laporan warga berstatus belum diverifikasi atau terverifikasi admin, berlaku sementara lalu hilang otomatis. Belum tentu benar; bukan peringatan resmi dan bukan layanan darurat. Jangan mendekati lokasi bahaya. Darurat: 112/110/113/119.'
      )
    );
    if (!aktif.length) {
      sec.appendChild(risikoEl('p', 'siaga-note', 'Belum ada laporan warga aktif saat ini.'));
    } else {
      var ul = risikoEl('ul', 'siaga-list laporan-list');
      aktif.forEach(function (item) {
        var li = risikoEl('li', 'siaga-item laporan-item');
        li.appendChild(
          risikoEl(
            'span',
            'laporan-dot ' + (item.status === 'terverifikasi' ? 'laporan-dot-ok' : 'laporan-dot-baru'),
            ''
          )
        );
        var body = risikoEl('div', 'siaga-item-body');
        body.appendChild(risikoEl('strong', '', item.judul));
        body.appendChild(
          risikoEl(
            'span',
            'siaga-item-meta',
            labelStatusLaporan(item.status) + ' · ' + labelJenisLaporan(item.jenis) +
              (item.kategori ? ' · ' + item.kategori : '')
          )
        );
        body.appendChild(
          risikoEl(
            'span',
            'siaga-item-meta',
            'Dilaporkan ' + (formatWaktuIso(item.created_at) || '-') + (item.wilayah ? ' · ' + item.wilayah : '')
          )
        );
        if (item.patokan) {
          body.appendChild(risikoEl('span', 'laporan-patokan', 'Patokan: ' + item.patokan));
        }
        if (item.deskripsi) {
          body.appendChild(
            risikoEl(
              'span',
              'siaga-item-meta',
              item.deskripsi.length > 140 ? item.deskripsi.slice(0, 137) + '…' : item.deskripsi
            )
          );
        }
        li.appendChild(body);
        // Laporan yang hanya memakai patokan tidak punya titik di peta.
        if (punyaTitik(item)) {
          var btn = risikoEl('button', 'siaga-focus', 'Lihat');
          btn.type = 'button';
          btn.setAttribute('aria-label', 'Lihat laporan warga ' + item.judul + ' di peta');
          btn.addEventListener('click', function () {
            fokusLaporan(item.id);
          });
          li.appendChild(btn);
        }
        ul.appendChild(li);
      });
      sec.appendChild(ul);
    }
    root.appendChild(sec);
  }

  // ---------- Form laporan: kirim ke API atau fallback alur lama ----------

  function cariWilayahAdmin(lat, lon) {
    var gj = state.admin;
    if (!gj || !Array.isArray(gj.features)) return '';
    function dalamRing(ring) {
      if (!Array.isArray(ring) || ring.length < 4) return false;
      var dalam = false;
      for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        var xi = ring[i][0];
        var yi = ring[i][1];
        var xj = ring[j][0];
        var yj = ring[j][1];
        var potong = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
        if (potong) dalam = !dalam;
      }
      return dalam;
    }
    for (var i = 0; i < gj.features.length; i++) {
      var f = gj.features[i];
      var props = f && f.properties;
      var geom = f && f.geometry;
      if (!props || !props.nama || !geom || !Array.isArray(geom.coordinates)) continue;
      if (geom.type === 'Polygon') {
        if (geom.coordinates[0] && dalamRing(geom.coordinates[0])) return props.nama;
      } else if (geom.type === 'MultiPolygon') {
        for (var p = 0; p < geom.coordinates.length; p++) {
          if (geom.coordinates[p][0] && dalamRing(geom.coordinates[p][0])) return props.nama;
        }
      }
    }
    return '';
  }

  function payloadLaporan() {
    var jenis = $('cJenis').value === 'Laporkan data salah' ? 'koreksi' : 'usul';
    var titik = formLapor.lokasi;
    var idData = jenis === 'koreksi' && $('cKategori').dataset.id ? $('cKategori').dataset.id : '';
    if (!idData && titik && titik.metode === 'fasilitas') idData = titik.id;
    return {
      jenis: jenis,
      judul: $('cNama').value.trim(),
      kategori: $('cKategori').value,
      deskripsi: $('cKet').value.trim(),
      perubahan: jenis === 'koreksi' ? $('cPerubahan').value : '',
      id_data: idData,
      lat: titik ? titik.lat : null,
      lon: titik ? titik.lon : null,
      location_text: $('cPatokan').value.trim(),
      location_method: titik ? titik.metode : 'patokan',
      accuracy_m: titik && titik.metode === 'gps' ? titik.akurasi : null,
      wilayah: titik ? cariWilayahAdmin(titik.lat, titik.lon) : '',
      turnstileToken: state.turnstileToken || '',
    };
  }

  function tampilkanFallbackLaporan(report, why) {
    $('contribText').value = report.text;
    configureContribLinks(report);
    if (why) $('contribNote').textContent = why + $('contribNote').textContent;
    $('contribForm').hidden = true;
    $('contribResult').hidden = false;
  }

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
        reject(new Error('Skrip Turnstile gagal dimuat.'));
      };
      document.head.appendChild(s);
    });
    return turnstileScriptPromise;
  }

  function siapkanTurnstile() {
    var box = $('cTurnstile');
    if (!box) return;
    var api = laporanApiUrl();
    var key = turnstileSiteKey();
    if (!api || !key) {
      box.hidden = true;
      box.textContent = '';
      return;
    }
    box.hidden = false;
    if (window.turnstile && state.turnstileWidget != null) return;
    muatSkripTurnstile()
      .then(function (ts) {
        if (!ts || state.turnstileWidget != null) return;
        box.textContent = '';
        state.turnstileWidget = ts.render(box, {
          sitekey: key,
          theme: 'light',
          callback: function (token) {
            state.turnstileToken = token || '';
          },
          'expired-callback': function () {
            state.turnstileToken = '';
          },
          'error-callback': function () {
            state.turnstileToken = '';
          },
        });
      })
      .catch(function (err) {
        box.textContent = 'Verifikasi keamanan gagal dimuat. Periksa koneksi lalu buka ulang dialog.';
        if (window.console && console.warn) console.warn('[turnstile] ' + ((err && err.message) || err));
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

  // ---------- Peta administrasi Kecamatan Kendal (20 desa/kelurahan) ----------
  // Data: data/administrasi-kendal.geojson (dibangun skrip/digitasi-administrasi.py).
  // Batas/luas perkiraan hasil digitalisasi gambar peta, bukan batas resmi.

  function formatLuas(n) {
    if (typeof n !== 'number' || !isFinite(n)) return '-';
    return n.toFixed(2).replace('.', ',');
  }

  function buatPopupAdmin(props) {
    var box = risikoEl('div', 'wilayah-popup');
    box.appendChild(risikoEl('h3', '', props.nama));
    box.appendChild(risikoEl('p', 'risk-popup-meta', 'Desa/kelurahan di Kecamatan Kendal, Kabupaten Kendal.'));
    box.appendChild(
      risikoEl(
        'p',
        '',
        'Luas perkiraan: ' + formatLuas(props.luas_km2) + ' km² (hasil digitalisasi peta, bukan angka resmi).'
      )
    );
    box.appendChild(risikoEl('p', 'risk-popup-meta', 'Sumber: gambar Peta Administrasi Kecamatan Kendal (WGS 1984).'));
    box.appendChild(
      risikoEl(
        'p',
        'risk-popup-note',
        'Batas perkiraan/indikatif, bukan batas administrasi resmi. Rujuk data BIG/pemerintah untuk keperluan resmi.'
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
    el.title = props.nama + ' — batas perkiraan';
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.setAttribute(
      'aria-label',
      props.nama + ', desa/kelurahan Kecamatan Kendal. Luas perkiraan ' +
        formatLuas(props.luas_km2) + ' kilometer persegi. Buka keterangan.'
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
    closeSheet($('wilayahSheet'));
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
      'Wilayah ' + entry.props.nama + ': batas perkiraan hasil digitalisasi, bukan batas resmi.'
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
            ? 'Gagal memuat data batas desa/kelurahan. Data ini tersimpan di situs; muat ulang halaman saat online.'
            : 'Memuat batas desa/kelurahan…'
        )
      );
      return;
    }

    var tags = risikoEl('div', 'siaga-tags');
    tags.appendChild(risikoEl('span', 'siaga-tag siaga-tag-warn', 'Batas perkiraan'));
    tags.appendChild(risikoEl('span', 'siaga-tag', fitur.length + ' desa/kelurahan'));
    tags.appendChild(risikoEl('span', 'siaga-tag', 'Hasil digitalisasi peta'));
    root.appendChild(tags);

    var info = risikoEl('div', 'siaga-alert wilayah-note');
    info.setAttribute('role', 'note');
    info.appendChild(risikoEl('strong', '', 'Bukan batas administrasi resmi.'));
    info.appendChild(
      document.createTextNode(
        ' Poligon dan luas di bawah adalah perkiraan hasil digitalisasi gambar Peta Administrasi ' +
          'Kecamatan Kendal (WGS 1984). Untuk keperluan hukum/resmi (sertifikat, sengketa, ' +
          'perencanaan resmi), rujuk data batas wilayah dari pemerintah/BIG.'
      )
    );
    root.appendChild(info);

    var sum = 0;
    fitur.forEach(function (f) {
      if (typeof f.properties.luas_km2 === 'number') sum += f.properties.luas_km2;
    });
    root.appendChild(
      risikoEl(
        'p',
        'siaga-source',
        'Sumber: gambar Peta Administrasi Kecamatan Kendal Kabupaten Kendal (sistem koordinat ' +
          'Geografis, WGS 1984). Total luas perkiraan ' + formatLuas(sum) + ' km². Diperbarui ' +
          formatTanggalIso(data.diperbarui) + '.'
      )
    );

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
    labelToggle.appendChild(document.createTextNode('Tampilkan batas desa/kelurahan di peta'));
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
        risikoEl('span', 'siaga-item-meta', 'Luas perkiraan ± ' + formatLuas(props.luas_km2) + ' km²')
      );
      li.appendChild(body);
      var btn = risikoEl('button', 'siaga-focus wilayah-focus', 'Lihat');
      btn.type = 'button';
      btn.setAttribute('aria-label', 'Lihat wilayah ' + props.nama + ' di peta');
      btn.addEventListener('click', function () {
        fokusWilayah(props.id);
      });
      li.appendChild(btn);
      list.appendChild(li);
    });
    root.appendChild(list);

    root.appendChild(
      risikoEl(
        'p',
        'siaga-note',
        'Warna mengikuti legenda peta sumber. Label nama di peta tampil saat lapisan aktif ' +
          '(zoom ≥ 11,2); klik label atau tombol "Lihat" untuk keterangan. Metode: ' +
          (data.metode || '-') + ' ' + (data.catatan || '')
      )
    );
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
    applyFieldMode(!document.body.classList.contains('field-mode'));
  });
  $('btnContrib').addEventListener('click', function () {
    runAction('dialog', { button: $('btnContrib') }, function () { openingContrib(); });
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
  $('cGps').addEventListener('click', ambilGpsLaporan);
  $('cPeta').addEventListener('click', mulaiPilihTitik);
  $('cGeser').addEventListener('click', mulaiPilihTitik);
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
    aturLokasi(null);
    tandaiCara('patokan');
    infoLokasi('Tanpa titik di peta. Laporan akan tampil di daftar, bukan di peta.');
    $('cPatokan').focus();
  });
  $('cHapusTitik').addEventListener('click', function () {
    aturLokasi(null);
    $('cGps').focus();
  });
  $('pickOk').addEventListener('click', function () { selesaiPilihTitik(true); });
  $('pickBatal').addEventListener('click', function () { selesaiPilihTitik(false); });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && formLapor.pin) selesaiPilihTitik(false);
  });
  $('contribForm').addEventListener('input', function () { formLapor.berisi = true; });
  $('cCaraLain').addEventListener('click', function () { tampilkanFallbackLaporan(buildReport(), ''); });
  $('cTutup').addEventListener('click', function () {
    $('contribDialog').close();
  });
  $('contribClose2').addEventListener('click', function () {
    $('contribDialog').close();
  });
  $('contribCopy').addEventListener('click', function () {
    var ta = $('contribText');
    var btn = $('contribCopy');
    runAction('copy', { button: btn, onError: function (err) { $('contribNote').textContent = err.message || 'Gagal menyalin.'; } }, function () {
      var copyPromise;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        copyPromise = navigator.clipboard.writeText(ta.value).catch(function () {
          ta.select();
          if (!document.execCommand('copy')) throw new Error('Gagal menyalin. Pilih teks secara manual.');
        });
      } else {
        ta.select();
        if (!document.execCommand('copy')) throw new Error('Gagal menyalin. Pilih teks secara manual.');
        copyPromise = Promise.resolve();
      }
      return copyPromise.then(function () {
        // Status ditulis di dalam dialog agar terbaca pembaca layar.
        $('contribNote').textContent = 'Laporan disalin. Belum terkirim: tempel di formulir atau pesan Anda.';
      });
    });
  });
  $('contribForm').addEventListener('submit', function (event) {
    event.preventDefault();
    if (formLapor.mengirim) return;
    $('cSukses').hidden = true;
    $('cSukses').textContent = '';
    $('cError').hidden = true;
    $('cError').textContent = '';
    var nama = $('cNama').value.trim();
    var patokan = $('cPatokan').value.trim();
    if (nama.length < 3) return gagalKirim('Nama tempat minimal 3 huruf.');
    if (!formLapor.lokasi && !patokan) return gagalKirim('Pilih lokasi dengan salah satu cara, atau tulis patokan.');
    if (patokan && patokan.length < 3) return gagalKirim('Patokan minimal 3 huruf.');

    if (!laporanApiUrl()) {
      tampilkanFallbackLaporan(buildReport(), '');
      return;
    }
    if (turnstileSiteKey() && !state.turnstileToken) {
      return gagalKirim('Selesaikan verifikasi keamanan (Turnstile) terlebih dahulu.');
    }
    tombolKirim('mengirim');
    actionStatus('Mengirim laporan…');
    kirimKeApi(payloadLaporan())
      .then(function (hasil) {
        if (hasil.ok && hasil.data && hasil.data.ok) {
          laporanTerkirim(normalisasiLaporan(hasil.data.item));
          return;
        }
        var status = Number(hasil.status || 0);
        var pesan = (hasil.data && hasil.data.error) || '';
        catatMasalah('laporan', 'HTTP ' + status + ' ' + pesan);
        tombolKirim('gagal');
        if (status >= 400 && status < 500) {
          gagalKirim(pesan || 'Laporan ditolak server. Periksa isian lalu coba lagi.');
        } else {
          $('cCaraLain').hidden = false;
          gagalKirim('Gagal terkirim: server sedang bermasalah. Isi laporan masih ada, coba lagi sebentar lagi.');
        }
      })
      .catch(function (err) {
        catatMasalah('laporan', err);
        tombolKirim('gagal');
        $('cCaraLain').hidden = false;
        gagalKirim('Gagal terkirim: server tidak bisa dihubungi. Isi laporan masih ada, periksa internet lalu coba lagi.');
      })
      .then(function () {
        actionStatus('');
        resetTurnstile();
      });
  });

  function laporanTerkirim(item) {
    $('contribForm').reset();
    delete $('cKategori').dataset.id;
    syncPerubahan();
    aturLokasi(null);
    formLapor.berisi = false;
    $('cCaraLain').hidden = true;
    tombolKirim('siap');
    $('cSukses').textContent =
      'Laporan terkirim. Statusnya belum diverifikasi, dan tampil sementara ' +
      (item && !punyaTitik(item) ? 'di daftar laporan (tombol Siaga).' : 'di peta dan di daftar laporan (tombol Siaga).');
    $('cSukses').hidden = false;
    $('cSukses').scrollIntoView({ block: 'nearest' });
    if (item) {
      state.laporan = [item].concat((state.laporan || []).filter(function (x) { return x.id !== item.id; }));
      state.laporanGagal = false;
      if (state.overlays.laporan === false) {
        state.overlays.laporan = true;
        var kotak = $('layerLaporan');
        if (kotak) kotak.checked = true;
      }
      renderLaporanMarkers();
      renderSiagaLaporan();
    }
    muatLaporan();
  }

  $('cJenis').addEventListener('change', syncPerubahan);
  $('contribFormLink').addEventListener('click', function (event) {
    if (navigator.onLine === false) {
      event.preventDefault();
      $('contribNote').textContent = 'Anda offline. Formulir tidak bisa dibuka; salin laporan dan kirim nanti.';
      return;
    }
    $('contribNote').textContent = 'Formulir diminta terbuka di tab baru. Laporan belum terkirim sebelum Anda menekan Kirim di sana.';
  });

  $('fieldNear').addEventListener('click', function () {
    $('sort').value = 'jarak';
    state.sort = 'jarak';
    locate();
  });
  $('fieldReport').addEventListener('click', function () {
    openingContrib();
  });
  $('btnEmergency').addEventListener('click', function () {
    openSheet($('emergencySheet'));
  });
  $('emergencyClose').addEventListener('click', function () {
    closeSheet($('emergencySheet'));
  });
  $('emergencySheet').addEventListener('click', function (event) {
    if (event.target === event.currentTarget) closeSheet(event.currentTarget);
  });
  $('btnSiaga').addEventListener('click', function () {
    renderSiaga();
    renderSiagaLaporan();
    segarkanLaporanJikaPerlu();
    openSheet($('siagaSheet'));
  });
  $('siagaClose').addEventListener('click', function () {
    closeSheet($('siagaSheet'));
  });
  $('siagaSheet').addEventListener('click', function (event) {
    if (event.target === event.currentTarget) closeSheet(event.currentTarget);
  });
  $('riskStrip').addEventListener('click', function () {
    renderSiaga();
    renderSiagaLaporan();
    segarkanLaporanJikaPerlu();
    openSheet($('siagaSheet'));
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
  [['btnLayers', 'layerSheet', 'layerClose'], ['btnInfo', 'infoDialog', 'infoClose']].forEach(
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
      renderChips();
      render();
      $('search').focus();
    });
  });

  $('search').addEventListener('input', function (event) {
    state.q = event.target.value;
    runAction('filter', {}, function () { render(); });
  });
  $('sort').addEventListener('change', function (event) {
    state.sort = event.target.value;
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
      'Peta 2D dipakai karena browser ini tidak mendukung WebGL. Tampilan 3D, terrain, serta peta Terang dan Gelap tidak tersedia.';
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
    return added.length;
  }

  function muatFasilitas() {
    $('dataRetry').hidden = true;
    $('info').textContent = 'Memuat data…';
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
        $('info').textContent = 'Daftar fasilitas belum bisa dimuat. Periksa koneksi internet, lalu coba lagi.';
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
