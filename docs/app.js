/* East Fryeburg terrain-adjusted temperature map (Leaflet). The model runs in the browser, per map tile, straight from
   the compact 10 m terrain arrays; nothing is pre-rendered. All units shown to the user are imperial. */
(function () {
  const E = window.Engine;
  const $ = function (s, el) { return (el || document).querySelector(s); };
  const NAME = { tmax: 'Tmax', tmin: 'Tmin' };
  const FT = 3.28084, MPH_PER_KT = 1.15078;                 // m -> ft;  kt -> mph
  const fmtFt = function (m) { return Math.round(m * FT).toLocaleString('en-US') + ' ft'; };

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
      return { izgF: ok ? latest.izg[t + '_f'] : 32, wind: i.wind_kt != null ? i.wind_kt : 3, clr: i.clear_frac != null ? i.clear_frac : 0.5 };      // wind kept in knots internally (that is what the model was fitted in)
    }
    const defaults = { dtrF: latest.inputs.dtr_c * 1.8, tmax: inp('tmax'), tmin: inp('tmin') };
    const state = { target: 'tmax', stretch: false, opacity: 0.85, dim: false, dtrF: defaults.dtrF, tmax: Object.assign({}, defaults.tmax), tmin: Object.assign({}, defaults.tmin) };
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
    L.control.scale({ metric: false, imperial: true, position: 'bottomleft' }).addTo(map);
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

    /* ---- boundaries, roads and place names (basemap.js), above the temperatures ---- */
    map.createPane('refs'); map.getPane('refs').style.zIndex = 440; map.getPane('refs').style.pointerEvents = 'none';
    const townLines = L.tileLayer.wms('https://tigerweb.geo.census.gov/arcgis/services/TIGERweb/tigerWMS_Current/MapServer/WMSServer',
      { layers: '55', format: 'image/png32', transparent: true, version: '1.3.0', pane: 'refs', opacity: 0.55, maxZoom: 19,
        attribution: 'Town lines: <a href="https://tigerweb.geo.census.gov/">U.S. Census Bureau TIGERweb</a>' }).addTo(map);
    const bmLines = new (BM.layer('lines'))().addTo(map), bmRoads = new (BM.layer('roads'))().addTo(map), bmLabels = new (BM.layer('labels'))().addTo(map);
    BM.load('data/basemap.json').catch(function (e) { console.warn(e); });
    BM.loadRoads('data/roads_major.json', 'data/roads_minor.json');
    map.attributionControl.addAttribution('Boundaries & names: Natural Earth, GeoNames, U.S. Census Bureau · Roads: © OpenStreetMap contributors');

    const outline = L.rectangle(bounds, { color: '#222', weight: 1.5, fill: false, dashArray: '6 4', interactive: false }).addTo(map);
    const izg = L.circleMarker(meta.izg, { radius: 6, color: '#000', weight: 2, fillColor: '#fff', fillOpacity: 1 }).bindTooltip('IZG — Fryeburg airport (reference station)').addTo(map);
    L.control.layers(base, { 'Temperature (10 m cells)': grid, 'State and county lines': bmLines, 'Roads, route shields and names': bmRoads, 'Place names': bmLabels, 'Town lines (Census)': townLines, 'Model domain outline': outline, 'IZG station': izg }, { position: 'topright' }).addTo(map);

    /* ---- recompute colour scale + redraw ---- */
    let pending = false;
    function recompute() {
      const i = state[state.target];
      const sc = { dtr: (state.dtrF / 1.8 - 10) / 10, wnd: i.wind / 5, clr: i.clr, s1: sinD, c1: cosD };
      try { cur.C = E.compileModel(latest.model[state.target].coef, sc); } catch (e) { $('#sub').textContent = e.message; return; }
      cur.refC = (i.izgF - 32) / 1.8;
      cur.stats = E.areaStats(P, cur.C, cur.refC, 4);
      cur.mean = cur.stats.mean;
      cur.k = state.stretch ? Math.min(40, Math.max(1, 10 / Math.max(0.01, cur.stats.hi - cur.stats.lo))) : 1;
      cur.lut = E.makeLUT(90);
      grid.redraw();
      $('#areaRange').textContent = NAME[state.target] + ' across the area (1st–99th percentile): ' + cur.stats.lo.toFixed(1) + '–' + cur.stats.hi.toFixed(1) + ' °F';
      drawLegend(); drawWarn(); drawFit();
    }
    function schedule() { if (pending) return; pending = true; setTimeout(function () { pending = false; recompute(); }, 90); }

    /* ---- cell value in a tooltip next to the cursor (hover on desktop, tap on touch) ---- */
    const tip = document.createElement('div'); tip.id = 'tip'; $('#map').appendChild(tip);
    function cellAt(ll) {
      const r = Math.floor((N - ll.lat) / meta.dlat), c = Math.floor((ll.lng - W) / meta.dlon);
      return (r < 0 || r >= meta.rows || c < 0 || c >= meta.cols) ? -1 : r * meta.cols + c;
    }
    function showTip(e) {
      const idx = cellAt(e.latlng);
      if (!cur.C || idx < 0) { tip.style.display = 'none'; return; }
      const o = E.cellValue(P, cur.C, cur.refC, idx), d = o.offC * 1.8;
      tip.innerHTML = '<b>' + NAME[state.target] + ' ' + o.vF.toFixed(1) + ' \u00b0F</b> (' + (d >= 0 ? '+' : '') + d.toFixed(1) + ' \u00b0F vs IZG)<br>elevation ' + fmtFt(o.zm) +
        (o.inTrain ? '' : '<br><span class="warn">above the training stations \u2014 extrapolated</span>');
      tip.style.display = 'block';
      const w = tip.offsetWidth, h = tip.offsetHeight, size = map.getSize(), p = e.containerPoint;
      tip.style.left = Math.max(4, Math.min(size.x - w - 4, p.x + 16 + w > size.x ? p.x - w - 12 : p.x + 16)) + 'px';
      tip.style.top = Math.max(4, Math.min(size.y - h - 4, p.y + 18 + h > size.y ? p.y - h - 12 : p.y + 18)) + 'px';
    }
    map.on('mousemove', showTip); map.on('click', showTip);
    let touched = false; map.getContainer().addEventListener('touchstart', function () { touched = true; }, { passive: true });
    map.on('mouseout', function () { if (!touched) tip.style.display = 'none'; });
    map.on('movestart zoomstart', function () { tip.style.display = 'none'; });

    /* ---- legend: continuous WPC ramp over the range of the area (colours are not banded) ---- */
    const legend = L.control({ position: 'bottomright' });
    legend.onAdd = function () { const d = L.DomUtil.create('div', 'box legend'); d.id = 'legend'; L.DomEvent.disableClickPropagation(d); return d; };
    legend.addTo(map);
    function niceStep(range) { const want = range / 5, c = [0.5, 1, 2, 5, 10]; for (const s of c) if (s >= want) return s; return 20; }
    function drawLegend() {
      const st = cur.stats, lo = st.lo, hi = Math.max(st.hi, lo + 0.5), stops = [];
      for (let i = 0; i <= 24; i++) { const v = lo + (hi - lo) * i / 24, rgb = E.smoothRGB(cur.mean + (v - cur.mean) * cur.k); stops.push('rgb(' + Math.round(rgb[0]) + ',' + Math.round(rgb[1]) + ',' + Math.round(rgb[2]) + ')'); }
      const step = niceStep(hi - lo); let ticks = '';
      for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks += '<span style="bottom:' + ((v - lo) / (hi - lo) * 100).toFixed(1) + '%">' + (Math.round(v * 10) / 10) + '</span>';
      $('#legend').innerHTML = '<div class="lt">' + NAME[state.target] + ' (°F)</div><div class="lg"><div class="bar" style="background:linear-gradient(to top,' + stops.join(',') + ')"></div><div class="tk">' + ticks + '</div></div>' +
        (state.stretch ? '<div class="lf">colours exaggerated ×' + cur.k.toFixed(1) + ' about ' + cur.mean.toFixed(1) + ' °F</div>' : '');
    }

    /* ---- model fit (R2) and equation, in imperial units ---- */
    function fmtC(x) { return (x >= 0 ? '+ ' : '− ') + Math.abs(x).toFixed(3); }
    function equation(t) {
      const co = latest.model[t].coef, keys = Object.keys(co).filter(function (k) { return k !== 'intercept'; });
      const lines = [NAME[t] + '(site) = ' + NAME[t] + '(IZG) + offset', 'offset (°F) = ' + (co.intercept * 1.8).toFixed(3)];
      keys.forEach(function (k) { lines.push('   ' + fmtC(co[k] * 1.8) + ' · ' + k.replace(/:/g, ' · ')); });
      return lines.join('\n');
    }
    const DEFS = 'dz   = (elevation − 439 ft) / 328 ft\ndhand = (height above the lowest ground within 0.6 mi − 76 ft) / 164 ft\nwnd  = IZG mean wind (mph) / 5.75\nclr  = fraction of IZG sky reports clear/few (0–1)\ndtr  = (IZG day range °F − 18) / 18\ns1, c1 = sin, cos of 2π · day of year / 365.25';
    function drawFit() {
      const m = latest.model[state.target]; if (!m || m.r2_abs_cv == null) { $('#fit').textContent = ''; return; }
      $('#fit').innerHTML = '<b>R² = ' + m.r2_abs_cv.toFixed(3) + '</b> (' + NAME[state.target] + ', cross-validated)<br>R² of the terrain adjustment alone = <b>' + m.r2_off_cv.toFixed(2) + '</b>';
      $('#fitbox').innerHTML =
        '<table><tr><th></th><th>' + NAME[state.target] + '</th></tr>' +
        '<tr><td>R², absolute temperature (cross-validated)</td><td>' + m.r2_abs_cv.toFixed(3) + '</td></tr>' +
        '<tr><td>R², absolute (in-sample)</td><td>' + m.r2_abs_in.toFixed(3) + '</td></tr>' +
        '<tr><td>R² using the airport alone</td><td>' + m.r2_abs_iz.toFixed(3) + '</td></tr>' +
        '<tr><td>R² of the terrain adjustment (cross-validated)</td><td>' + m.r2_off_cv.toFixed(2) + '</td></tr>' +
        '<tr><td>R² of the terrain adjustment (in-sample)</td><td>' + m.r2_off_in.toFixed(2) + '</td></tr>' +
        '<tr><td>Typical error (RMSE), model / airport alone</td><td>' + (m.rmse_c * 1.8).toFixed(1) + ' / ' + (m.rmse_iz_c * 1.8).toFixed(1) + ' °F</td></tr>' +
        '<tr><td>Station-days / stations</td><td>' + m.n + ' / ' + m.stations + '</td></tr></table>' +
        '<p>Cross-validated = every station held out in turn, so it is predicted without having been used. The absolute R² is high mainly because the airport already tracks the weather; the adjustment R² is the share of the airport-to-site difference that terrain and weather type explain.</p>' +
        '<pre>' + equation(state.target) + '\n\n' + DEFS + '</pre>';
    }

    /* ---- control panel ---- */
    const panel = L.control({ position: 'bottomleft' });
    panel.onAdd = function () {
      const d = L.DomUtil.create('div', 'box panel');
      d.innerHTML =
        '<div class="row seg"><label><input type="radio" name="tgt" value="tmax" checked> Tmax <small>(11 am–6 pm)</small></label><label><input type="radio" name="tgt" value="tmin"> Tmin <small>(3–7 am)</small></label></div>' +
        '<div class="row">Opacity <input id="op" type="range" min="10" max="100" value="85"></div>' +
        '<div class="row"><label><input type="checkbox" id="stretch"> Exaggerate small differences</label></div>' +
        '<div class="row"><label><input type="checkbox" id="dim"> Fade terrain above 1,919 ft (beyond the training stations)</label></div>' +
        '<div id="areaRange" class="row"></div><div id="fit" class="row"></div>' +
        '<details><summary>Model fit &amp; equation</summary><div id="fitbox"></div></details>' +
        '<details><summary>What-if inputs</summary>' +
        '<label>IZG temp <b id="v_izg"></b><input id="s_izg" type="range" min="-40" max="100" step="0.5"></label>' +
        '<label>IZG wind <b id="v_wind"></b><input id="s_wind" type="range" min="0" max="30" step="0.5"></label>' +
        '<label>Clear sky <b id="v_clr"></b><input id="s_clr" type="range" min="0" max="100" step="5"></label>' +
        '<label>IZG day range <b id="v_dtr"></b><input id="s_dtr" type="range" min="9" max="108" step="1"></label>' +
        '<button id="reset" type="button">Reset to latest</button><div id="warn"></div></details>';
      L.DomEvent.disableClickPropagation(d); L.DomEvent.disableScrollPropagation(d);
      return d;
    };
    panel.addTo(map);

    function syncSliders() {
      const i = state[state.target];
      $('#s_izg').value = i.izgF; $('#s_wind').value = i.wind * MPH_PER_KT; $('#s_clr').value = Math.round(i.clr * 100); $('#s_dtr').value = Math.round(state.dtrF);
      $('#v_izg').textContent = i.izgF.toFixed(1) + ' °F'; $('#v_wind').textContent = (i.wind * MPH_PER_KT).toFixed(1) + ' mph';
      $('#v_clr').textContent = Math.round(i.clr * 100) + '%'; $('#v_dtr').textContent = Math.round(state.dtrF) + ' °F';
    }
    function drawWarn() {
      const i = state[state.target], w = [], tr = (TR.wind_kt || {})[state.target], dtrC = state.dtrF / 1.8, td = TR.dtr_c;
      if (tr && (i.wind < tr[0] - 0.01 || i.wind > tr[1] + 0.01)) w.push('wind outside training range (' + (tr[0] * MPH_PER_KT).toFixed(1) + '–' + (tr[1] * MPH_PER_KT).toFixed(1) + ' mph)');
      if (td && (dtrC < td[0] - 0.01 || dtrC > td[1] + 0.01)) w.push('day range outside training range (' + Math.round(td[0] * 1.8) + '–' + Math.round(td[1] * 1.8) + ' °F)');
      $('#warn').textContent = w.length ? '⚠ ' + w.join('; ') + ' — extrapolating' : '';
    }
    function bind(id, fn) { $(id).addEventListener('input', function (e) { fn(parseFloat(e.target.value)); syncSliders(); schedule(); }); }
    bind('#s_izg', function (v) { state[state.target].izgF = v; });
    bind('#s_wind', function (v) { state[state.target].wind = v / MPH_PER_KT; });
    bind('#s_clr', function (v) { state[state.target].clr = v / 100; });
    bind('#s_dtr', function (v) { state.dtrF = v; });
    $('#op').addEventListener('input', function (e) { state.opacity = e.target.value / 100; grid.setOpacity(state.opacity); });
    $('#dim').addEventListener('change', function (e) { state.dim = e.target.checked; grid.redraw(); });
    $('#stretch').addEventListener('change', function (e) { state.stretch = e.target.checked; recompute(); });
    document.querySelectorAll('input[name=tgt]').forEach(function (el) { el.addEventListener('change', function () { state.target = el.value; syncSliders(); recompute(); }); });
    $('#reset').addEventListener('click', function () {
      state.dtrF = defaults.dtrF; state.tmax = Object.assign({}, defaults.tmax); state.tmin = Object.assign({}, defaults.tmin); syncSliders(); recompute();
    });

    syncSliders(); recompute();
    if (window.innerWidth < 700) $('#legend').classList.add('compact');
    window.__map = { map: map, state: state, P: P, cur: cur, meta: meta, grid: grid, recompute: recompute, E: E, 
      expectedColor: function (ll) {            // colour the tile renderer should have painted at this point (used by tests)
        const idx = cellAt(ll); if (idx < 0) return null;
        const o = E.cellValue(P, cur.C, cur.refC, idx), u = cur.mean + (o.vF - cur.mean) * cur.k, li = E.lutIndex(u);
        const v = (state.dim && !o.inTrain) ? cur.lut.dim[li] : cur.lut.on[li];
        return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24];
      } };
  }
})();
