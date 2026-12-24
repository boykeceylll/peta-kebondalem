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

  var map;
  try {
    map = new maplibregl.Map({
      container: 'map',
      style: STYLES.jalan,
      center: CENTER_LNGLAT,
      zoom: 15,
      pitch: 0,
      bearing: 0,
      maxPitch: 70,
      attributionControl: { compact: false },
    });
  } catch (err) {
    document.getElementById('map').innerHTML =
      '<p style="padding:16px;color:#5c6b7a">Peta 3D membutuhkan browser yang mendukung WebGL.</p>';
    document.getElementById('info').textContent = 'Gagal membuat peta: ' + (err.message || err);
    return;
  }

  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');

  // Penanda pusat Kebondalem.
  var centerEl = document.createElement('div');
  centerEl.className = 'marker-center';
  centerEl.title = 'Pusat Kebondalem';
  new maplibregl.Marker({ element: centerEl, anchor: 'center' })
    .setLngLat(CENTER_LNGLAT)
    .setPopup(
      new maplibregl.Popup({ offset: 14 }).setHTML(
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
    overlays: { sungai: true, jalan: true, batas: true },
    geo: { sungai: null, jalan: null, batas: null },
    route: null,
    terrain: false,
    cameras: null,
    cameraMarkers: new Map(),
    verifikasi: {},
    jumlahTambahan: 0,
  };
  var userMarker = null;
  var styleReady = false;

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
      ['basemap', 'layerSungai', 'layerJalan', 'layerBatas', 'layerTerrain'].forEach(function (id) {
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
    if (options && options.pulse) $('fieldNear').classList.add('is-pulsing');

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
      if (options && options.pulse) $('fieldNear').classList.remove('is-pulsing');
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
    terverifikasi: '✓ Terverifikasi',
    'perlu-diperiksa': '! Perlu diperiksa',
    belum: '? Belum terverifikasi',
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
    layerIds.forEach(function (id) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
    });
  }

  function applyOverlayVisibility() {
    setVis(['sungai-line'], state.overlays.sungai);
    setVis(['jalan-utama-line'], state.overlays.jalan);
    setVis(['batas-fill', 'batas-line'], state.overlays.batas);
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
          'line-color': '#1b6fd1',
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
          paint: { 'fill-color': '#1b6fd1', 'fill-opacity': 0.07 },
        });
      }
      if (!map.getLayer('batas-line')) {
        map.addLayer({
          id: 'batas-line',
          type: 'line',
          source: 'batas-perkiraan',
          paint: {
            'line-color': '#1b6fd1',
            'line-width': 2,
            'line-dasharray': [3, 2],
            'line-opacity': 0.85,
          },
        });
      }
    }

    if (state.terrain) applyTerrainLayer();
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

  map.on('style.load', function () {
    styleReady = true;
    ensureOverlays();
  });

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
    PKMotion.roll($('routeBox').querySelector('span'), 'route');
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
    if (map.getSource('rute')) {
      map.getSource('rute').setData({ type: 'FeatureCollection', features: [] });
    }
    var box = $('routeBox');
    if (window.PKMotion) PKMotion.leave(box);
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
        showRouteBox('Gagal menghitung rute ke ' + item.nama + ': ' + (err.message || err) + '. Coba lagi saat online.');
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
        var bounds = new maplibregl.LngLatBounds(coords[0], coords[0]);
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
        $('map').scrollIntoView({ behavior: 'smooth', block: 'center' });
      }).catch(function (err) {
        throw err;
      });
    });
  }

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
    var popup = new maplibregl.Popup({ offset: 14, maxWidth: '280px' }).setHTML(popupHtml(item));
    popup.on('open', function () { el.classList.add('is-selected'); selectCard(item.id); });
    popup.on('close', function () {
      el.classList.remove('is-selected');
      if (state.selectedId === item.id) selectCard(null);
    });
    return new maplibregl.Marker({ element: el, anchor: 'center' })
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
    var before = window.PKMotion && PKMotion.chipsBefore();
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
    if (before) PKMotion.chipsAfter(before);
  }

  function focusItem(item) {
    if (window.PKMotion) PKMotion.toMap(document.activeElement);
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
    $('map').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function renderList(items) {
    var list = $('list');
    var before = window.PKMotion && PKMotion.listBefore();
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
      if (before) PKMotion.listAfter(before);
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
      badge.style.background = cat ? cat.warna : '#666666';
      badge.textContent = cat ? cat.label : item.kategori;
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
    if (before) PKMotion.listAfter(before);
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
    if (window.PKMotion) PKMotion.roll($('info'), 'info');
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
      'Lokasi tidak bisa diambil' +
      (err && err.message ? ': ' + err.message : '') +
      '. Pastikan GPS/Lokasi HP aktif dan izin lokasi diizinkan.'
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
      pulse: true,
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
          userMarker = new maplibregl.Marker({ element: el, anchor: 'center' })
            .setLngLat([lon, lat])
            .setPopup(
              new maplibregl.Popup({ offset: 14 }).setHTML(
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
    $('contribForm').reset();
    $('cError').hidden = true;
    $('contribResult').hidden = true;
    $('contribForm').hidden = false;
    if (!$('cLat').value || !$('cLon').value) {
      var c = map.getCenter();
      $('cLat').value = c.lat.toFixed(5);
      $('cLon').value = c.lng.toFixed(5);
    }
    if (!$('cKategori').options.length && state.data) fillCategorySelect();
    if (item) {
      var cat = categoryById(item.kategori);
      $('cJenis').value = 'Laporkan data salah';
      $('cNama').value = item.nama;
      $('cKategori').value = cat ? cat.label : 'Lainnya';
      $('cLat').value = String(item.lat);
      $('cLon').value = String(item.lon);
      $('cKategori').dataset.id = item.id;
    } else {
      delete $('cKategori').dataset.id;
    }
    syncPerubahan();
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
  }

  function buildReport() {
    var jenis = $('cJenis').value;
    var nama = $('cNama').value.trim();
    var kategori = $('cKategori').value;
    var lat = $('cLat').value.trim();
    var lon = $('cLon').value.trim();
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

  function coordError(lat, lon) {
    if (!lat && !lon) return '';
    var a = Number(lat);
    var b = Number(lon);
    if (!lat || !lon || !isFinite(a) || !isFinite(b) || Math.abs(a) > 90 || Math.abs(b) > 180) {
      return 'Koordinat tidak valid. Isi keduanya dengan angka (lat, lon) atau kosongkan keduanya.';
    }
    return '';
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
    var el = document.createElement('div');
    el.className = 'marker-camera';
    el.title = item.nama || 'Kamera publik';
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', 'Kamera publik: ' + (item.nama || 'tanpa nama'));
    var popup = new maplibregl.Popup({ offset: 14, maxWidth: '260px' }).setHTML(
      '<h3>' +
        esc(item.nama || 'Kamera publik') +
        '</h3><p>' +
        esc(item.pengelola || '') +
        '</p><p>Kamera publik resmi. Buka menu "Kamera publik" untuk melihat.</p>'
    );
    var marker = new maplibregl.Marker({ element: el, anchor: 'center' })
      .setLngLat([item.lon, item.lat])
      .setPopup(popup)
      .addTo(map);
    state.cameraMarkers.set(idx, marker);
  }

  function openCameraDialog() {
    renderCameras();
    var dlg = $('cameraDialog');
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
  }

  function renderCameras() {
    var list = $('cameraList');
    list.textContent = '';
    var items = (state.cameras && state.cameras.items) || [];
    if (!items.length) {
      var p = document.createElement('p');
      p.className = 'hint';
      p.textContent =
        'Belum ada kamera publik resmi yang terdaftar untuk wilayah ini. Tambahkan kamera milik desa/instansi yang resmi dipublikasikan (dengan izin) ke data/kamera.json.';
      list.appendChild(p);
      return;
    }

    items.forEach(function (item, idx) {
      var card = document.createElement('div');
      card.className = 'camera-item';

      var title = document.createElement('h3');
      title.textContent = item.nama || 'Kamera publik';
      card.appendChild(title);

      var meta = document.createElement('p');
      meta.textContent =
        (item.pengelola ? 'Pengelola: ' + item.pengelola : '') +
        (item.izin ? (item.pengelola ? ' · ' : '') + item.izin : '');
      if (meta.textContent) card.appendChild(meta);

      if (item.jenis === 'youtube') {
        var vid = youtubeId(item.url || '');
        if (vid) {
          var ifr = document.createElement('iframe');
          ifr.className = 'camera-embed';
          ifr.src = 'https://www.youtube-nocookie.com/embed/' + vid + '?rel=0';
          ifr.loading = 'lazy';
          ifr.allowFullscreen = true;
          ifr.referrerPolicy = 'no-referrer';
          ifr.title = item.nama || 'Kamera publik';
          card.appendChild(ifr);
        } else {
          var bad = document.createElement('p');
          bad.textContent = 'URL YouTube tidak valid (harus https).';
          card.appendChild(bad);
        }
      } else if (item.jenis === 'gambar') {
        if (isHttpsUrl(item.url || '')) {
          var img = document.createElement('img');
          img.className = 'camera-embed';
          img.src = item.url;
          img.alt = item.nama || 'Kamera publik';
          img.loading = 'lazy';
          img.referrerPolicy = 'no-referrer';
          card.appendChild(img);
        } else {
          var bad2 = document.createElement('p');
          bad2.textContent = 'URL gambar tidak valid (harus https).';
          card.appendChild(bad2);
        }
      }

      var actions = document.createElement('div');
      actions.className = 'actions';

      if (typeof item.lat === 'number' && typeof item.lon === 'number') {
        var btnMap2 = document.createElement('button');
        btnMap2.type = 'button';
        btnMap2.textContent = 'Lihat di peta';
        btnMap2.addEventListener('click', function () {
          $('cameraDialog').close();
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
    $('cameraDialog').close();
  });
  $('layerTerrain').addEventListener('change', function (event) {
    var checked = event.target.checked;
    runAction('terrain', { key: 'terrain' }, function () {
      if (checked) enableTerrain();
      else disableTerrain();
      return true;
    });
  });
  $('cAmbil').addEventListener('click', function () {
    var c = map.getCenter();
    $('cLat').value = c.lat.toFixed(5);
    $('cLon').value = c.lng.toFixed(5);
  });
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
    var error = coordError($('cLat').value.trim(), $('cLon').value.trim());
    $('cError').textContent = error;
    $('cError').hidden = !error;
    if (error) return;
    var report = buildReport();
    $('contribText').value = report.text;
    configureContribLinks(report);
    $('contribForm').hidden = true;
    $('contribResult').hidden = false;
  });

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
  $('btnEmergency').addEventListener('click', function () {
    openSheet($('emergencySheet'));
  });
  $('emergencyClose').addEventListener('click', function () {
    closeSheet($('emergencySheet'));
  });
  $('emergencySheet').addEventListener('click', function (event) {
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

  $('resetFilter').addEventListener('click', function () {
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
  window.addEventListener('offline', updateOnline);
  updateOnline();

  map.on('error', function (event) {
    if (event && event.error && window.console && console.warn) {
      console.warn('[peta]', event.error.message || event.error);
    }
  });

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
      $('info').textContent = 'Gagal memuat data fasilitas: ' + err.message;
      $('footer').textContent =
        'Data © OpenStreetMap contributors (ODbL 1.0). Jalankan lewat server lokal/HTTPS agar data JSON bisa dimuat.';
    });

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
