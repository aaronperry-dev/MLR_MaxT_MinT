/* East Fryeburg terrain-adjusted temperature map (Leaflet). The model runs in the browser, per map tile, straight from
   the compact 10 m terrain arrays; nothing is pre-rendered. */
(function () {
  const E = window.Engine;
  const $ = function (s, el) { return (el || document).querySelector(s); };
  const NAME = { tmax: 'Tmax', tmin: 'Tmin' };

  async function gunzip(buf) {
    const u8 = new Uint8Array(buf);
    if (u8[0] === 0x1f && u8[1] === 0x8b) {
      if (typeof DecompressionStream === 'undefined') throw new Error('This browser is too old (needs Chrome 80+, Safari 16.4+ or Firefox 113+).');
      return await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    }
    return buf;
  }
  const get = function (u, type) { return fetch(u, { cache: type === 'json' ? 'no-store' : 'default' }).then(function (r) { if (!r.ok) throw new Error(u + ' ' + r.status); return type === 'json' ? r.json() : r.arrayBuffer(); }); };

  $('#sub').textContent = 'Loading terrain (about 10 MB the first time, cached afterwards)…';
  Promise.all([get('data/latest.json', 'json'), get('data/terrain.json', 'json'), get('data/terrain_z.dat'), get('data/terrain_hand.dat')])
    .then(async function (r) { init(r[0], r[1], await gunzip(r[2]), await gunzip(r[3])); })
    .catch(function (err) { $('#sub').textContent = 'Could not load data: ' + err.message; });

  function init(latest, meta, zRaw, hRaw) {
    const P = { rows: meta.rows, cols: meta.cols, z: E.decodeZ(zRaw, meta.rows, meta.cols), hand: new Uint8Array(hRaw), zScale: meta.z_scale,
      handStep: meta.hand_step, refZ: meta.ref_z, refHand: meta.ref_hand, trainZ0: meta.train.z[0], trainZ1: meta.train.z[1], trainH: meta.train.hand_max };
    const S = meta.bounds[0][0], W = meta.bounds[0][1], N = meta.bounds[1][0];
    const sinD = Math.sin(2 * Math.PI * latest.doy / 365.25), cosD = Math.cos(2 * Math.PI * latest.doy / 365.25), TR = latest.training_range || {};

    function inp(t) {
      const ok = latest[t] && latest[t].status === 'ok', i = (latest.inputs && latest.inputs[t]) || {};
      return { izgF: ok ? latest.izg[t + '_f'] : 32, wind: i.wind_kt != null ? i.wind_kt : 3, clr: i.clear_frac != null ? i.clear_frac : 0.5 };
    }
    const defaults = { dtrF: latest.inputs.dtr_c * 1.8, tmax: inp('tmax'), tmin: inp('tmin') };
    const state = { target: 'tmax', mode: 'step1', opacity: 0.85, dim: true, full: false, dtrF: defaults.dtrF, tmax: Object.assign({}, defaults.tmax), tmin: Object.assign({}, defaults.tmin) };
    const cur = { C: null, refC: 0, mean: 32, k: 1, lut: null, stats: null };

    /* ---- header ---- */
    const err = function (t) { return (latest[t] && latest[t].typical_error_f != null) ? '±' + latest[t].typical_error_f : '?'; };
    let sub = 'Analysis for ' + latest.date + ' (local day) · IZG Tmax ' + (latest.izg.tmax_f != null ? latest.izg.tmax_f + ' °F' : 'n/a') +
      ' / Tmin ' + (latest.izg.tmin_f != null ? latest.izg.tmin_f + ' °F' : 'n/a') + ' · typical error ' + err('tmax') + ' / ' + err('tmin') + ' °F · updated ' + latest.generated_utc;
    const ageH = (Date.now() - Date.parse(latest.generated_utc.replace(' ', 'T'))) / 36e5;
    if (ageH > 48) sub += ' · ⚠ data is ' + Math.round(ageH / 24) + ' days old';
    $('#sub').textContent = sub;

    /* ---- map + basemaps ---- */
    const bounds = L.latLngBounds(meta.bounds);
    const map = L.map('map', { zoomSnap: 0.25, minZoom: 6, maxZoom: 19 });
    const base = {
      'OpenStreetMap': L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }),
      'USGS Topo': L.tileLayer('https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 16, maxZoom: 19, attribution: 'Tiles courtesy of the <a href="https://usgs.gov/">U.S. Geological Survey</a>' }),
      'Satellite (Esri)': L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 18, maxZoom: 19, attribution: 'Tiles © Esri — Esri, Maxar, Earthstar Geographics, and the GIS User Community' }),
      'OpenTopoMap': L.tileLayer('https://tile.opentopomap.org/{z}/{x}/{y}.png', { maxNativeZoom: 17, maxZoom: 19, attribution: '© OpenStreetMap contributors, SRTM | Style © <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)' })
    };
    base['OpenStreetMap'].addTo(map);
    map.fitBounds(bounds, { padding: [6, 6] });
    map.attributionControl.addAttribution('Data compiled and map created by Aaron Perry (<a href="https://aaronperry-dev.github.io">aaronperry-dev.github.io</a>)');

    /* ---- temperature layer: one 256 px tile at a time, each pixel sampled from the 10 m cell beneath it (no smoothing) ---- */
    const Grid = L.GridLayer.extend({
      createTile: function (coords) {
        const tile = document.createElement('canvas'); tile.width = tile.height = 256;
        if (!cur.C) return tile;
        const ctx = tile.getContext('2d'), img = ctx.createImageData(256, 256), buf = new Uint32Array(img.data.buffer);
        E.renderTile(buf, E.tileIndices(coords.z, coords.x, coords.y, 256, meta), P, cur.C, cur.refC, cur.mean, cur.k, cur.lut, state.dim);
        ctx.putImageData(img, 0, 0);
        return tile;
      }
    });
    const grid = new Grid({ tileSize: 256, bounds: bounds, opacity: state.opacity, className: 'pix', minZoom: 6, maxZoom: 19 }).addTo(map);
    /* ---- administrative boundaries + place names, drawn above the temperature layer (clicks pass through) ---- */
    map.createPane('refs'); map.getPane('refs').style.zIndex = 450; map.getPane('refs').style.pointerEvents = 'none';
    const TIGER = 'https://tigerweb.geo.census.gov/arcgis/services/TIGERweb/tigerWMS_Current/MapServer/WMSServer';
    const wms = function (layers, extra) {
      return L.tileLayer.wms(TIGER, Object.assign({ layers: layers, format: 'image/png32', transparent: true, version: '1.3.0', pane: 'refs', maxZoom: 19,
        attribution: 'Boundaries: <a href="https://tigerweb.geo.census.gov/">U.S. Census Bureau TIGERweb</a>' }, extra || {}));
    };
    const counties = wms('10,11').addTo(map);                      // 11 = counties, 10 = county labels
    const towns = wms('54,55').addTo(map);                         // 55 = county subdivisions (Maine/NH towns), 54 = labels
    const places = wms('48,49');                                   // incorporated places (cities / CDPs), off by default
    const names = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
      { pane: 'refs', maxNativeZoom: 18, maxZoom: 19, attribution: 'Place names & state/country boundaries \u00a9 Esri' }).addTo(map);
    const outline = L.rectangle(bounds, { color: '#222', weight: 1.5, fill: false, dashArray: '6 4', interactive: false }).addTo(map);
    const izg = L.circleMarker(meta.izg, { radius: 6, color: '#000', weight: 2, fillColor: '#fff', fillOpacity: 1 }).bindTooltip('IZG — Fryeburg airport (reference station)').addTo(map);
    L.control.layers(base, { 'Temperature (10 m cells)': grid, 'Place names + state lines (Esri)': names, 'Counties (Census)': counties, 'Towns / county subdivisions (Census)': towns, 'Incorporated places (Census)': places, 'Model domain outline': outline, 'IZG station': izg }, { position: 'topright' }).addTo(map);

    /* ---- recompute colour scale + redraw ---- */
    let pending = false;
    function recompute() {
      const i = state[state.target];
      const sc = { dtr: (state.dtrF / 1.8 - 10) / 10, wnd: i.wind / 5, clr: i.clr, s1: sinD, c1: cosD };
      try { cur.C = E.compileModel(latest.model[state.target].coef, sc); } catch (e) { $('#sub').textContent = e.message; return; }
      cur.refC = (i.izgF - 32) / 1.8;
      cur.stats = E.areaStats(P, cur.C, cur.refC, 4);
      cur.mean = cur.stats.mean;
      cur.k = state.mode === 'stretch' ? Math.min(40, Math.max(1, 10 / Math.max(0.01, cur.stats.hi - cur.stats.lo))) : 1;
      cur.lut = E.makeLUT(state.mode, 90);
      grid.redraw();
      $('#areaRange').textContent = NAME[state.target] + ' (1–99th pct of the domain): ' + cur.stats.lo.toFixed(1) + '–' + cur.stats.hi.toFixed(1) + ' °F';
      drawLegend(); drawWarn();
    }
    function schedule() { if (pending) return; pending = true; setTimeout(function () { pending = false; recompute(); }, 90); }

    /* ---- readout (hover on desktop, tap on touch) ---- */
    const info = L.control({ position: 'topleft' });
    info.onAdd = function () { const d = L.DomUtil.create('div', 'box'); d.id = 'readout'; d.textContent = 'Hover or tap the map for a cell value'; return d; };
    info.addTo(map);
    function cellAt(ll) {
      const r = Math.floor((N - ll.lat) / meta.dlat), c = Math.floor((ll.lng - W) / meta.dlon);
      return (r < 0 || r >= meta.rows || c < 0 || c >= meta.cols) ? -1 : r * meta.cols + c;
    }
    function readout(ll) {
      const el = $('#readout'), idx = cellAt(ll);
      if (!cur.C || idx < 0) { el.textContent = 'Outside the model domain'; return; }
      const o = E.cellValue(P, cur.C, cur.refC, idx), d = o.offC * 1.8;
      el.innerHTML = '<b>' + NAME[state.target] + ' ' + o.vF.toFixed(1) + ' °F</b> (' + (d >= 0 ? '+' : '') + d.toFixed(1) + ' vs IZG)<br>elev ' + o.zm.toFixed(0) + ' m / ' + (o.zm * 3.28084).toFixed(0) + ' ft' +
        (o.inTrain ? '' : '<br><span class="warn">outside training terrain — extrapolated</span>');
    }
    map.on('mousemove', function (e) { readout(e.latlng); });
    map.on('click', function (e) { readout(e.latlng); });

    /* ---- legend (WPC ramp) ---- */
    const legend = L.control({ position: 'bottomright' });
    legend.onAdd = function () { const d = L.DomUtil.create('div', 'box legend'); d.id = 'legend'; L.DomEvent.disableClickPropagation(d); return d; };
    legend.addTo(map);
    const hex = function (rgb) { return 'rgb(' + Math.round(rgb[0]) + ',' + Math.round(rgb[1]) + ',' + Math.round(rgb[2]) + ')'; };
    function drawLegend() {
      const st = cur.stats, rows = []; let title = '°F — WPC ramp, 1 °F steps', foot = '';
      if (state.mode === 'bins5') {
        title = '°F — WPC ramp, 5 °F bins';
        const lo = E.binIndex(st.lo), hi = E.binIndex(st.hi), a = state.full ? 0 : Math.max(0, lo - 1), b = state.full ? E.NB - 1 : Math.min(E.NB - 1, hi + 1);
        for (let k = b; k >= a; k--) rows.push({ rgb: E.RAMP[k], label: E.binLabel(k), on: k >= lo && k <= hi });
        foot = '<label class="lf"><input type="checkbox" id="fullramp"' + (state.full ? ' checked' : '') + '> full ramp</label>';
      } else if (state.mode === 'step1') {
        const a = Math.floor(st.lo), b = Math.floor(st.hi), g = Math.max(1, Math.ceil((b - a + 1) / 14));
        for (let t = a; t <= b; t += g) rows.push({ rgb: E.smoothRGB(t + g / 2), label: t + '–' + (t + g), on: true });
        rows.reverse();
      } else {
        title = '°F — WPC ramp, stretched ×' + cur.k.toFixed(1); foot = '<div class="lf">each colour step ≈ ' + (1 / cur.k).toFixed(2) + ' °F</div>';
        const ua = Math.floor(cur.mean + (st.lo - cur.mean) * cur.k), ub = Math.floor(cur.mean + (st.hi - cur.mean) * cur.k);
        for (let u = ua; u <= ub; u++) rows.push({ rgb: E.smoothRGB(u + 0.5), label: (cur.mean + (u - cur.mean) / cur.k).toFixed(1), on: true });
        rows.reverse();
      }
      let h = '<div class="lt">' + title + '</div>';
      rows.forEach(function (r) { h += '<div class="lr' + (r.on ? ' on' : '') + '"><i style="background:' + hex(r.rgb) + '"></i>' + r.label + '</div>'; });
      $('#legend').innerHTML = h + foot;
      const fr = $('#fullramp'); if (fr) fr.onchange = function (e) { state.full = e.target.checked; drawLegend(); };
    }

    /* ---- control panel ---- */
    const panel = L.control({ position: 'bottomleft' });
    panel.onAdd = function () {
      const d = L.DomUtil.create('div', 'box panel');
      d.innerHTML =
        '<div class="row seg"><label><input type="radio" name="tgt" value="tmax" checked> Tmax <small>(16–22Z)</small></label><label><input type="radio" name="tgt" value="tmin"> Tmin <small>(08–12Z)</small></label></div>' +
        '<div class="row seg"><label><input type="radio" name="mode" value="step1" checked> 1 °F</label><label><input type="radio" name="mode" value="bins5"> 5 °F bins</label><label><input type="radio" name="mode" value="stretch"> Stretch</label></div>' +
        '<div class="row">Opacity <input id="op" type="range" min="10" max="100" value="85"></div>' +
        '<div class="row"><label><input type="checkbox" id="dim" checked> Dim terrain outside training range</label></div>' +
        '<div id="areaRange" class="row"></div>' +
        '<details><summary>What-if inputs</summary>' +
        '<label>IZG temp <b id="v_izg"></b><input id="s_izg" type="range" min="-40" max="100" step="0.5"></label>' +
        '<label>IZG wind <b id="v_wind"></b><input id="s_wind" type="range" min="0" max="25" step="0.5"></label>' +
        '<label>Clear sky <b id="v_clr"></b><input id="s_clr" type="range" min="0" max="100" step="5"></label>' +
        '<label>IZG day range <b id="v_dtr"></b><input id="s_dtr" type="range" min="5" max="60" step="1"></label>' +
        '<button id="reset" type="button">Reset to latest</button><div id="warn"></div></details>';
      L.DomEvent.disableClickPropagation(d); L.DomEvent.disableScrollPropagation(d);
      return d;
    };
    panel.addTo(map);

    function syncSliders() {
      const i = state[state.target];
      $('#s_izg').value = i.izgF; $('#s_wind').value = i.wind; $('#s_clr').value = Math.round(i.clr * 100); $('#s_dtr').value = Math.round(state.dtrF);
      $('#v_izg').textContent = i.izgF.toFixed(1) + ' °F'; $('#v_wind').textContent = i.wind.toFixed(1) + ' kt';
      $('#v_clr').textContent = Math.round(i.clr * 100) + '%'; $('#v_dtr').textContent = Math.round(state.dtrF) + ' °F';
    }
    function drawWarn() {
      const i = state[state.target], w = [], tr = (TR.wind_kt || {})[state.target], dtrC = state.dtrF / 1.8, td = TR.dtr_c;
      if (tr && (i.wind < tr[0] - 0.01 || i.wind > tr[1] + 0.01)) w.push('wind outside training range (' + tr[0] + '–' + tr[1] + ' kt)');
      if (td && (dtrC < td[0] - 0.01 || dtrC > td[1] + 0.01)) w.push('day range outside training range (' + Math.round(td[0] * 1.8) + '–' + Math.round(td[1] * 1.8) + ' °F)');
      $('#warn').textContent = w.length ? '⚠ ' + w.join('; ') + ' — extrapolating' : '';
    }
    function bind(id, fn) { $(id).addEventListener('input', function (e) { fn(parseFloat(e.target.value)); syncSliders(); schedule(); }); }
    bind('#s_izg', function (v) { state[state.target].izgF = v; });
    bind('#s_wind', function (v) { state[state.target].wind = v; });
    bind('#s_clr', function (v) { state[state.target].clr = v / 100; });
    bind('#s_dtr', function (v) { state.dtrF = v; });
    $('#op').addEventListener('input', function (e) { state.opacity = e.target.value / 100; grid.setOpacity(state.opacity); });
    $('#dim').addEventListener('change', function (e) { state.dim = e.target.checked; grid.redraw(); });
    document.querySelectorAll('input[name=tgt]').forEach(function (el) { el.addEventListener('change', function () { state.target = el.value; syncSliders(); recompute(); }); });
    document.querySelectorAll('input[name=mode]').forEach(function (el) { el.addEventListener('change', function () { state.mode = el.value; recompute(); }); });
    $('#reset').addEventListener('click', function () {
      state.dtrF = defaults.dtrF; state.tmax = Object.assign({}, defaults.tmax); state.tmin = Object.assign({}, defaults.tmin); syncSliders(); recompute();
    });

    syncSliders(); recompute();
    if (window.innerWidth < 700) $('#legend').classList.add('compact');
    window.__map = { map: map, state: state, P: P, cur: cur, meta: meta, grid: grid, recompute: recompute, E: E,
      expectedColor: function (ll) {            // colour the tile renderer should have painted at this point (used by tests)
        const idx = cellAt(ll); if (idx < 0) return null;
        const o = E.cellValue(P, cur.C, cur.refC, idx), u = cur.mean + (o.vF - cur.mean) * cur.k;
        let li = Math.floor(u) + E.LUT_OFF; li = Math.max(0, Math.min(255, li));
        const v = (state.dim && !o.inTrain) ? cur.lut.dim[li] : cur.lut.on[li];
        return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24];
      } };
  }
})();
