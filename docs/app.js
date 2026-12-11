/* Mount Washington Valley Weather Model: terrain-adjusted temperature maps (Leaflet): Tmax and Tmin side by side, panned and zoomed together, one shared colour scale.
   The model runs in the browser, per map tile, straight from the compact 10 m terrain arrays; nothing is pre-rendered. Imperial units throughout. */
(function () {
  const E = window.Engine;
  const $ = function (s, el) { return (el || document).querySelector(s); };
  const NAME = { tmax: 'Tmax', tmin: 'Tmin' }, WIN = { tmax: 'about 11 am–6 pm', tmin: 'about 3–7 am' };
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
    const bounds = L.latLngBounds(meta.bounds);

    function inp(t) {
      const st = latest[t] && latest[t].status, ok = st === 'ok', i = (latest.inputs && latest.inputs[t]) || {}, fc = st === 'forecast' && latest.forecast;
      return { izgF: ok ? latest.izg[t + '_f'] : (fc ? fc.izg_tmax_f : 32), wind: i.wind_kt != null ? i.wind_kt : 3, clr: i.clear_frac != null ? i.clear_frac : 0.5 };      // wind kept in knots internally (what the model was fitted in)
    }
    const fcMode = !!(latest.tmax && latest.tmax.status === 'forecast' && latest.forecast);
    const tmaxTitle = function (isFc) { return isFc ? '<b>Maximum temperature</b> \u00b7 Tmax FORECAST for ' + latest.forecast.date + ' (Gray 12Z sounding, \u00b1' + latest.tmax.typical_error_f + ' \u00b0F)' : '<b>Maximum temperature</b> \u00b7 Tmax (' + WIN.tmax + ')'; };
    const defaults = { dtrF: latest.inputs.dtr_c * 1.8, tmax: inp('tmax'), tmin: inp('tmin') };
    const state = { opacity: 0.85, dim: false, contrast: 1, dtrF: defaults.dtrF, tmax: Object.assign({}, defaults.tmax), tmin: Object.assign({}, defaults.tmin) };
    const shared = { lo: 32, hi: 45, mean: 38, k: 1, lut: null };      // ONE colour scale for both maps

    /* ---- header ---- */
    const err = function (t) { return (latest[t] && latest[t].typical_error_f != null) ? '±' + latest[t].typical_error_f : '?'; };
    const dp = latest.date.split('-').map(Number), dlab = new Date(dp[0], dp[1] - 1, dp[2]).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    let sub = 'Terrain-adjusted Tmax and Tmin \u00b7 10 m USGS 3DEP grid, 22.7 \u00d7 20.5 mi \u00b7 Analysis for ' + (latest.partial_day ? 'today, ' : 'the last completed day, ') + dlab + ' \u00b7 IZG Tmax ' + (latest.izg.tmax_f != null ? latest.izg.tmax_f + ' °F' : (fcMode ? latest.forecast.izg_tmax_f + ' °F (sounding forecast)' : 'n/a')) +
      ' / Tmin ' + (latest.izg.tmin_f != null ? latest.izg.tmin_f + ' °F' : 'n/a') + ' · typical error ' + err('tmax') + ' / ' + err('tmin') + ' °F · updated ' + latest.generated_utc;
    const ageH = (Date.now() - Date.parse(latest.generated_utc.replace(' ', 'T'))) / 36e5;
    if (ageH > 48) sub += ' · ⚠ data is ' + Math.round(ageH / 24) + ' days old';
    $('#sub').textContent = sub;

    /* ---- one map per product ---- */
    const Grid = L.GridLayer.extend({
      initialize: function (prod, opts) { this._prod = prod; L.GridLayer.prototype.initialize.call(this, opts); },
      createTile: function (coords) {
        const tile = document.createElement('canvas'); tile.width = tile.height = 256; const cur = this._prod.cur;
        if (!cur.C || !shared.lut) return tile;
        const ctx = tile.getContext('2d'), img = ctx.createImageData(256, 256), buf = new Uint32Array(img.data.buffer);
        E.renderTile(buf, E.tileIndices(coords.z, coords.x, coords.y, 256, meta), P, cur.C, cur.refC, shared.mean, shared.k, shared.lut, state.dim);
        ctx.putImageData(img, 0, 0);
        return tile;
      }
    });
    const TIGER = 'https://tigerweb.geo.census.gov/arcgis/services/TIGERweb/tigerWMS_Current/MapServer/WMSServer';

    function makeMap(elId, target) {
      const prod = { target: target, cur: { C: null, refC: 0, stats: null }, bases: {}, over: {} };
      const map = prod.map = L.map(elId, { zoomSnap: 0.25, minZoom: 6, maxZoom: 19 });
      prod.bases = {
        'OpenStreetMap': L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }),
        'USGS Topo': L.tileLayer('https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 16, maxZoom: 19, attribution: 'Tiles courtesy of the <a href="https://usgs.gov/">U.S. Geological Survey</a>' }),
        'Satellite (Esri)': L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 18, maxZoom: 19, attribution: 'Tiles © Esri — Esri, Maxar, Earthstar Geographics, and the GIS User Community' }),
        'OpenTopoMap': L.tileLayer('https://tile.opentopomap.org/{z}/{x}/{y}.png', { maxNativeZoom: 17, maxZoom: 19, attribution: '© OpenStreetMap contributors, SRTM | Style © <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)' })
      };
      prod.bases['USGS Topo'].addTo(map);
      map.createPane('refs'); map.getPane('refs').style.zIndex = 440; map.getPane('refs').style.pointerEvents = 'none';
      const bm = BM.attach(map);
      prod.grid = new Grid(prod, { tileSize: 256, bounds: bounds, opacity: state.opacity, className: 'pix', minZoom: 6, maxZoom: 19, zIndex: 5, keepBuffer: 1 }).addTo(map);
      prod.over = {
        'Temperature (10 m cells)': prod.grid,
        'State and county lines': new (bm.layer('lines'))(),
        'Roads, shields and names (Esri)': L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', { pane: 'refs', maxNativeZoom: 19, maxZoom: 19, updateWhenIdle: true, keepBuffer: 1, attribution: 'Roads: Esri, HERE, Garmin, \u00a9 OpenStreetMap contributors' }),
        'Roads (OpenStreetMap vector, own style)': new (bm.layer('roads'))(),
        'Terrain contours (minor / major)': new (bm.layer('contours'))(),
        'Peaks and mountain names': new (bm.layer('peaks'))(),
        'Place names': new (bm.layer('labels'))(),
        'Town lines (Census)': L.tileLayer.wms(TIGER, { layers: '55', format: 'image/png32', transparent: true, version: '1.3.0', pane: 'refs', opacity: 0.55, maxZoom: 19, updateWhenIdle: true, keepBuffer: 1, attribution: 'Town lines: <a href="https://tigerweb.geo.census.gov/">U.S. Census Bureau TIGERweb</a>' }),
        'Model domain outline': L.rectangle(bounds, { color: '#222', weight: 1.5, fill: false, dashArray: '6 4', interactive: false }),
        'IZG station': L.circleMarker(meta.izg, { radius: 6, color: '#000', weight: 2, fillColor: '#fff', fillOpacity: 1 }).bindTooltip('IZG — Fryeburg airport (reference station)')
      };
      Object.keys(prod.over).forEach(function (k) { if (k !== 'Temperature (10 m cells)' && k.indexOf('Terrain contours') !== 0 && k.indexOf('Roads (OpenStreetMap') !== 0) prod.over[k].addTo(map); });       // contours and the own-style vector roads are off until switched on
      map.fitBounds(bounds, { padding: [6, 6] });
      L.control.scale({ metric: false, imperial: true, position: 'bottomleft' }).addTo(map);
      map.attributionControl.addAttribution('Data compiled and map created by Aaron Perry (<a href="https://aaronperry-dev.github.io">aaronperry-dev.github.io</a>) · Boundaries & names: Natural Earth, GeoNames, U.S. Census Bureau · Roads: © OpenStreetMap contributors');
      // map title, tooltip and the twin cursor
      const el = map.getContainer();
      prod.title = document.createElement('div'); prod.title.className = 'mtitle'; prod.title.innerHTML = '<b>' + (target === 'tmax' ? 'Maximum' : 'Minimum') + ' temperature</b> · ' + NAME[target] + ' (' + WIN[target] + ')'; el.appendChild(prod.title);
      prod.tip = document.createElement('div'); prod.tip.className = 'tip'; el.appendChild(prod.tip);
      prod.cursor = document.createElement('div'); prod.cursor.className = 'xh'; el.appendChild(prod.cursor);
      return prod;
    }
    const A = makeMap('mapA', 'tmax'), B = makeMap('mapB', 'tmin'), prods = [A, B];
    BM.setTerrain(P, meta); BM.loadPeaks('data/peaks.json');
    BM.load('data/basemap.json').catch(function (e) { console.warn(e); });
    BM.loadRoads('data/roads_major.json', 'data/roads_minor.json');

    /* ---- the two maps move as one ---- */
    let lock = false;
    function same(a, b) { return a.getZoom() === b.getZoom() && a.getCenter().distanceTo(b.getCenter()) < 0.5; }
    function nudge(b, c, z, animate) { BM.hold = true; try { b.setView(c, z, { animate: animate }); } finally { BM.hold = false; } }       // twin follows the leader without repainting the vector overlay every frame
    function link(a, b) {
      a.on('move zoom', function () { if (lock || same(a, b)) return; lock = true; nudge(b, a.getCenter(), a.getZoom(), false); lock = false; });
      a.on('zoomanim', function (e) { if (lock) return; lock = true; nudge(b, e.center, e.zoom, true); lock = false; });
      a.on('moveend', function () { if (lock) return; if (!same(a, b)) { lock = true; nudge(b, a.getCenter(), a.getZoom(), false); lock = false; } BM.redrawAll(); });
    }
    link(A.map, B.map); link(B.map, A.map);
    B.map.setView(A.map.getCenter(), A.map.getZoom(), { animate: false });

    /* ---- one layers control (on the right map) drives both maps ---- */
    L.control.layers(B.bases, B.over, { position: 'topright' }).addTo(B.map);
    B.map.on('baselayerchange', function (e) {
      Object.keys(A.bases).forEach(function (k) { const l = A.bases[k]; if (k === e.name) { if (!A.map.hasLayer(l)) A.map.addLayer(l); l.bringToBack(); } else if (A.map.hasLayer(l)) A.map.removeLayer(l); });
    });
    B.map.on('overlayadd', function (e) { const l = A.over[e.name]; if (l && !A.map.hasLayer(l)) A.map.addLayer(l); });
    B.map.on('overlayremove', function (e) { const l = A.over[e.name]; if (l && A.map.hasLayer(l)) A.map.removeLayer(l); });

    /* ---- high-elevation Tmin: Gray 12Z sounding for the shape of the profile, pinned to the regression at the top of the training range and to the observed Mount Washington Tmin ---- */
    function buildSnd(C, refC) {
      const S = latest.sounding; if (!S) return null;
      const out = { z0: S.z0, step: S.step, a: S.a, b: S.b, off: [] }, A = latest.anchor;
      if (A && S.tc) {
        const Tz = function (z) { const f = (z - S.z0) / S.step, n = S.tc.length - 1; if (f <= 0) return S.tc[0]; if (f >= n) return S.tc[n]; const k = Math.floor(f), t = f - k; return S.tc[k] * (1 - t) + S.tc[k + 1] * t; };
        const d0 = refC + E.regOff(C, (S.a - P.refZ) / 100, 1.0) - Tz(S.a), dm = A.tmin_c - Tz(A.z_m);          // deviation of the profile from the sounding at 585 m (regression) and at Mount Washington (observed)
        for (let i = 0; i < S.tc.length; i++) { const z = S.z0 + i * S.step, f = Math.max(0, Math.min(1, (z - S.a) / (A.z_m - S.a))); out.off.push(Tz(z) + d0 + (dm - d0) * f - refC); }
        out.anchored = true;
      } else out.off = S.off.slice();
      return out;
    }

    /* ---- recompute: both models, ONE colour scale ---- */
    let pending = false;
    function recompute() {
      prods.forEach(function (p) {
        const i = state[p.target], sc = { dtr: (state.dtrF / 1.8 - 10) / 10, wnd: i.wind / 5, clr: i.clr, s1: sinD, c1: cosD };
        try { p.cur.C = E.compileModel(latest.model[p.target].coef, sc); } catch (e) { $('#sub').textContent = e.message; return; }
        p.cur.refC = (i.izgF - 32) / 1.8;
        if (p.target === 'tmin') p.cur.C.snd = buildSnd(p.cur.C, p.cur.refC);          // high-elevation Tmin profile (sounding shape, pinned to the regression below and Mount Washington above)
        p.cur.stats = E.areaStats(P, p.cur.C, p.cur.refC, 4);
      });
      const a = A.cur.stats, b = B.cur.stats;
      shared.lo = Math.min(a.lo, b.lo); shared.hi = Math.max(a.hi, b.hi, shared.lo + 0.5); shared.mean = (shared.lo + shared.hi) / 2;
      shared.k = state.contrast; shared.lut = E.makeLUT(90);
      prods.forEach(function (p) { p.grid.redraw(); });
      $('#areaRange').innerHTML = 'Range across the area (1st–99th pct): Tmax ' + a.lo.toFixed(1) + '–' + a.hi.toFixed(1) + ', Tmin ' + b.lo.toFixed(1) + '–' + b.hi.toFixed(1) + ' °F';
      drawLegend(); drawWarn(); drawFit();
    }
    function schedule() { if (pending) return; pending = true; setTimeout(function () { pending = false; recompute(); }, 90); }

    /* ---- cell value: tooltip next to the cursor; the other map shows the same spot with its own value ---- */
    function cellAt(ll) {
      const r = Math.floor((N - ll.lat) / meta.dlat), c = Math.floor((ll.lng - W) / meta.dlon);
      return (r < 0 || r >= meta.rows || c < 0 || c >= meta.cols) ? -1 : r * meta.cols + c;
    }
    function hideAll() { prods.forEach(function (x) { x.tip.style.display = 'none'; x.cursor.style.display = 'none'; x.lastIdx = -2; }); }
    function showTip(p, ll, ring) {
      const idx = cellAt(ll), tip = p.tip, pt = p.map.latLngToContainerPoint(ll);
      if (!p.cur.C || idx < 0) { tip.style.display = 'none'; p.cursor.style.display = 'none'; p.lastIdx = -2; return; }
      if (ring) { p.cursor.style.display = 'block'; p.cursor.style.transform = 'translate(' + (pt.x - 9) + 'px,' + (pt.y - 9) + 'px)'; } else p.cursor.style.display = 'none';
      if (idx !== p.lastIdx || tip.style.display !== 'block') {        // rebuild the text only when the cell changes
        const o = E.cellValue(P, p.cur.C, p.cur.refC, idx);
        tip.innerHTML = '<b>' + NAME[p.target] + ' ' + o.vF.toFixed(1) + ' \u00b0F</b><br>elevation ' + fmtFt(o.zm) +
          (o.inTrain ? '' : (o.w > 0 ? '<br><span class="warn">above the training stations \u2014 ' + Math.round(o.w * 100) + '% from the Gray 12Z sounding and Mount Washington</span>' : '<br><span class="warn">above the training stations \u2014 extrapolated</span>'));
        tip.style.display = 'block'; p.lastIdx = idx; p.tw = tip.offsetWidth; p.th = tip.offsetHeight;
      }
      const size = p.map.getSize(), w = p.tw || 150, h = p.th || 40;
      const x = Math.max(4, Math.min(size.x - w - 4, pt.x + 16 + w > size.x ? pt.x - w - 12 : pt.x + 16)), y = Math.max(4, Math.min(size.y - h - 4, pt.y + 18 + h > size.y ? pt.y - h - 12 : pt.y + 18));
      tip.style.transform = 'translate(' + x + 'px,' + y + 'px)';
    }
    let touched = false, moving = null, hoverRAF = 0, pend = null;
    function hover(p, ll) { const q = prods[p === A ? 1 : 0]; showTip(p, ll, false); showTip(q, ll, true); }
    prods.forEach(function (p) {
      p.map.getContainer().addEventListener('touchstart', function () { touched = true; }, { passive: true });
      const go = function (e) { if (moving) return; pend = { p: p, ll: e.latlng }; if (!hoverRAF) hoverRAF = requestAnimationFrame(function () { hoverRAF = 0; if (pend && !moving) hover(pend.p, pend.ll); }); };     // at most one update per frame, none while panning
      p.map.on('mousemove', go); p.map.on('click', function (e) { if (!moving) hover(p, e.latlng); });
      p.map.on('mouseout', function () { if (touched) return; pend = null; hideAll(); });
      p.map.on('dragstart zoomstart', function () { moving = p; pend = null; hideAll(); });
      p.map.on('moveend', function () { if (moving === p) moving = null; });
    });

    /* ---- legend (shared): continuous WPC ramp over the combined range, identical for both maps ---- */
    const legend = L.control({ position: 'bottomright' });
    legend.onAdd = function () { const d = L.DomUtil.create('div', 'box legend'); d.id = 'legend'; L.DomEvent.disableClickPropagation(d); return d; };
    legend.addTo(B.map);
    function niceStep(range) { const want = range / ($('#legend').classList.contains('compact') ? 7 : 15), c = [0.5, 1, 2, 5, 10, 20, 25, 50]; for (const s of c) if (s >= want) return s; return 100; }
    function drawLegend() {
      // the WHOLE WPC ramp (colour scale -45..105 F), not just the predicted values; tick labels are the real temperatures that map to each colour
      const uLo = -45, uHi = 105, k = shared.k, m = shared.mean, stops = [];
      for (let i = 0; i <= 60; i++) { const u = uLo + (uHi - uLo) * i / 60, rgb = E.smoothRGB(u); stops.push('rgb(' + Math.round(rgb[0]) + ',' + Math.round(rgb[1]) + ',' + Math.round(rgb[2]) + ')'); }
      const vOf = function (u) { return m + (u - m) / k; }, uOf = function (v) { return m + (v - m) * k; }, pct = function (u) { return ((u - uLo) / (uHi - uLo) * 100); };
      const vLo = vOf(uLo), vHi = vOf(uHi), step = niceStep(vHi - vLo); let ticks = '';
      for (let v = Math.ceil(vLo / step) * step; v <= vHi + 1e-9; v += step) ticks += '<span style="bottom:' + pct(uOf(v)).toFixed(1) + '%">' + (Math.round(v * 10) / 10) + '</span>';
      $('#legend').innerHTML = '<div class="lt">Temperature (\u00b0F)<br><small>same scale on both maps</small></div><div class="lg"><div class="bar" style="background:linear-gradient(to top,' + stops.join(',') + ')"></div><div class="tk">' + ticks + '</div></div>' +
        (k > 1 ? '<div class="lf">colors exaggerated \u00d7' + k.toFixed(1) + ' about ' + m.toFixed(1) + ' \u00b0F (set contrast to \u00d71 for the standard WPC scale)</div>' : '<div class="lf">standard WPC scale</div>');
    }

    /* ---- model fit (R2) and equations, imperial ---- */
    const fmtC = function (x) { return (x >= 0 ? '+ ' : '− ') + Math.abs(x).toFixed(3); };
    function equation(t) {
      const co = latest.model[t].coef, keys = Object.keys(co).filter(function (k) { return k !== 'intercept'; });
      const lines = [NAME[t] + '(site) = ' + NAME[t] + '(IZG) + offset', 'offset (°F) = ' + (co.intercept * 1.8).toFixed(3)];
      keys.forEach(function (k) { lines.push('   ' + fmtC(co[k] * 1.8) + ' · ' + k.replace(/:/g, ' · ')); });
      return lines.join('\n');
    }
    const DEFS = 'dz   = (elevation − 439 ft) / 328 ft\ndhand = (height above the lowest ground within 0.6 mi − 76 ft) / 164 ft\nwnd  = IZG mean wind (mph) / 5.75\nclr  = fraction of IZG sky reports clear/few (0–1)\ndtr  = (IZG day range °F − 18) / 18\ns1, c1 = sin, cos of 2π · day of year / 365.25';
    function drawFit() {
      const m1 = latest.model.tmax, m2 = latest.model.tmin; if (!m1 || m1.r2_abs_cv == null) return;
      $('#fit').innerHTML = '<b>R²</b> (cross-validated): Tmax <b>' + m1.r2_abs_cv.toFixed(3) + '</b>, Tmin <b>' + m2.r2_abs_cv.toFixed(3) + '</b><br>R² of the terrain adjustment alone: Tmax <b>' + m1.r2_off_cv.toFixed(2) + '</b>, Tmin <b>' + m2.r2_off_cv.toFixed(2) + '</b>';
      const row = function (lab, f) { return '<tr><td>' + lab + '</td><td>' + f(m1) + '</td><td>' + f(m2) + '</td></tr>'; };
      $('#fitbox').innerHTML = '<table><tr><th></th><th>Tmax</th><th>Tmin</th></tr>' +
        row('R², absolute temperature (cross-validated)', function (m) { return m.r2_abs_cv.toFixed(3); }) + row('R², absolute (in-sample)', function (m) { return m.r2_abs_in.toFixed(3); }) +
        row('R² using the airport alone', function (m) { return m.r2_abs_iz.toFixed(3); }) + row('R² of the terrain adjustment (cross-validated)', function (m) { return m.r2_off_cv.toFixed(2); }) +
        row('R² of the terrain adjustment (in-sample)', function (m) { return m.r2_off_in.toFixed(2); }) +
        row('Typical error (RMSE), model', function (m) { return (m.rmse_c * 1.8).toFixed(1) + ' °F'; }) + row('Typical error, airport alone', function (m) { return (m.rmse_iz_c * 1.8).toFixed(1) + ' °F'; }) +
        row('Station-days / stations', function (m) { return m.n + ' / ' + m.stations; }) + '</table>' +
        (latest.sounding ? '<p><b>High-elevation Tmin.</b> Above 1,919 ft the Tmin map blends the regression with the free-air temperature from the Gray (GYX) radiosonde of ' + latest.sounding.valid + ' (0% at 1,919 ft, 100% at 3,280 ft), because the valley-trained terrain terms cannot see the air above the night-time inversion. The profile follows the sounding, is pinned to the regression at 1,919 ft and, when available, to the observed Mount Washington low (' + (latest.anchor ? (latest.anchor.tmin_c * 1.8 + 32).toFixed(1) + ' \u00b0F, ' + latest.anchor.valid : 'not available today') + '). Tmax uses the regression alone.</p>' : '') + '<p>Cross-validated = every station held out in turn, so it is predicted without having been used. The absolute R² is high mainly because the airport already tracks the weather; the adjustment R² is the share of the airport-to-site difference that terrain and weather type explain.</p>' +
        '<pre>' + equation('tmax') + '\n\n' + equation('tmin') + '\n\n' + DEFS + '</pre>';
    }

    /* ---- control panel (left map) ---- */
    const wi = function (t) {
      return '<div class="wh">' + NAME[t] + ' inputs</div>' +
        '<label>IZG temp <b id="v_izg_' + t + '"></b><input id="s_izg_' + t + '" type="range" min="-40" max="100" step="0.5"></label>' +
        '<label>IZG wind <b id="v_wind_' + t + '"></b><input id="s_wind_' + t + '" type="range" min="0" max="30" step="0.5"></label>' +
        '<label>Clear sky <b id="v_clr_' + t + '"></b><input id="s_clr_' + t + '" type="range" min="0" max="100" step="5"></label><div class="warn" id="warn_' + t + '"></div>';
    };
    const panel = L.control({ position: 'bottomleft' });
    panel.onAdd = function () {
      const d = L.DomUtil.create('div', 'box panel');
      d.innerHTML = '<details id="ctl"' + (window.innerWidth >= 800 ? ' open' : '') + '><summary><b>Controls &amp; model fit</b></summary>' +
        '<div class="row">Opacity <input id="op" type="range" min="10" max="100" value="85"></div>' +
        '<div class="row">Color contrast <b id="v_ct">×1.0 (true scale)</b><input id="ct" type="range" min="1" max="8" step="0.5" value="1"></div>' +
        '<div class="row"><label><input type="checkbox" id="dim"> Fade terrain above 1,919 ft (beyond the training stations)</label></div>' +
        '<div id="areaRange" class="row"></div>' +
        (latest.forecast && !fcMode ? '<div id="fc" class="row"><b>Sounding forecast (' + latest.forecast.date + ')</b><br>Gray 12Z MaxT ' + latest.forecast.maxt_f + ' \u00b0F \u2192 airport Tmax \u2248 ' + latest.forecast.izg_tmax_f + ' \u00b0F (typical error \u00b1' + latest.forecast.rmse_f + ' \u00b0F, larger than the analysis)<br><button id="applyfc" type="button">Show this forecast on the Tmax map</button></div>' : '') + 
        '<details><summary>What-if inputs</summary>' + wi('tmax') + wi('tmin') +
        '<label>IZG day range <b id="v_dtr"></b><input id="s_dtr" type="range" min="9" max="108" step="1"></label>' +
        '<button id="reset" type="button">Reset to latest</button></details>' +
        '<details><summary>Model fit &amp; equation</summary><div id="fitbox"></div></details></details><div id="fit" class="row"></div>';
      L.DomEvent.disableClickPropagation(d); L.DomEvent.disableScrollPropagation(d);
      return d;
    };
    panel.addTo(A.map);

    function syncSliders() {
      ['tmax', 'tmin'].forEach(function (t) {
        const i = state[t];
        $('#s_izg_' + t).value = i.izgF; $('#s_wind_' + t).value = i.wind * MPH_PER_KT; $('#s_clr_' + t).value = Math.round(i.clr * 100);
        $('#v_izg_' + t).textContent = i.izgF.toFixed(1) + ' °F'; $('#v_wind_' + t).textContent = (i.wind * MPH_PER_KT).toFixed(1) + ' mph'; $('#v_clr_' + t).textContent = Math.round(i.clr * 100) + '%';
      });
      $('#s_dtr').value = Math.round(state.dtrF); $('#v_dtr').textContent = Math.round(state.dtrF) + ' °F';
    }
    function drawWarn() {
      ['tmax', 'tmin'].forEach(function (t) {
        const i = state[t], w = [], tr = (TR.wind_kt || {})[t], dtrC = state.dtrF / 1.8, td = TR.dtr_c;
        if (tr && (i.wind < tr[0] - 0.01 || i.wind > tr[1] + 0.01)) w.push('wind outside training range (' + (tr[0] * MPH_PER_KT).toFixed(1) + '–' + (tr[1] * MPH_PER_KT).toFixed(1) + ' mph)');
        if (td && (dtrC < td[0] - 0.01 || dtrC > td[1] + 0.01)) w.push('day range outside training range (' + Math.round(td[0] * 1.8) + '–' + Math.round(td[1] * 1.8) + ' °F)');
        $('#warn_' + t).textContent = w.length ? '⚠ ' + w.join('; ') + ' — extrapolating' : '';
      });
    }
    function bind(id, fn) { $(id).addEventListener('input', function (e) { fn(parseFloat(e.target.value)); syncSliders(); schedule(); }); }
    ['tmax', 'tmin'].forEach(function (t) {
      bind('#s_izg_' + t, function (v) { state[t].izgF = v; }); bind('#s_wind_' + t, function (v) { state[t].wind = v / MPH_PER_KT; }); bind('#s_clr_' + t, function (v) { state[t].clr = v / 100; });
    });
    bind('#s_dtr', function (v) { state.dtrF = v; });
    $('#op').addEventListener('input', function (e) { state.opacity = e.target.value / 100; prods.forEach(function (p) { p.grid.setOpacity(state.opacity); }); });
    $('#ct').addEventListener('input', function (e) { state.contrast = parseFloat(e.target.value); $('#v_ct').textContent = '×' + state.contrast.toFixed(1) + (state.contrast === 1 ? ' (true scale)' : ''); schedule(); });
    $('#dim').addEventListener('change', function (e) { state.dim = e.target.checked; prods.forEach(function (p) { p.grid.redraw(); }); });
    $('#reset').addEventListener('click', function () { A.title.innerHTML = tmaxTitle(fcMode); state.dtrF = defaults.dtrF; state.tmax = Object.assign({}, defaults.tmax); state.tmin = Object.assign({}, defaults.tmin); syncSliders(); recompute(); });

    if (latest.forecast && !fcMode) $('#applyfc').addEventListener('click', function () {
      const f = latest.forecast; state.tmax.izgF = f.izg_tmax_f; state.tmax.wind = f.wind_kt; state.tmax.clr = f.clear_frac;
      A.title.innerHTML = '<b>Maximum temperature</b> \u00b7 Tmax FORECAST for ' + f.date + ' (from Gray 12Z sounding, \u00b1' + f.rmse_f + ' \u00b0F)';
      syncSliders(); recompute();
    });
    syncSliders(); recompute();
    if (fcMode) A.title.innerHTML = tmaxTitle(true);
    if (window.innerWidth < 800) $('#legend').classList.add('compact');
    window.addEventListener('resize', function () { prods.forEach(function (p) { p.map.invalidateSize(); }); });
    setTimeout(function () { prods.forEach(function (p) { p.map.invalidateSize(); }); B.map.setView(A.map.getCenter(), A.map.getZoom(), { animate: false }); }, 50);
    window.__maps = { A: A, B: B, state: state, shared: shared, P: P, meta: meta, E: E, recompute: recompute,
      expectedColor: function (p, ll) {            // colour the tile renderer should have painted at this point (used by tests)
        const idx = cellAt(ll); if (idx < 0) return null;
        const o = E.cellValue(P, p.cur.C, p.cur.refC, idx), u = shared.mean + (o.vF - shared.mean) * shared.k, li = E.lutIndex(u);
        const v = (state.dim && !o.inTrain) ? shared.lut.dim[li] : shared.lut.on[li];
        return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24];
      } };
  }
})();
