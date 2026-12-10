/* East Fryeburg terrain-adjusted temperature map (Leaflet). All model maths runs in the browser. */
(function () {
  const E = window.Engine;
  const $ = (s, el) => (el || document).querySelector(s);
  const NAME = { tmax: 'Tmax', tmin: 'Tmin' };
  const WIN = { tmax: '16–22Z window', tmin: '08–12Z window' };

  Promise.all([
    fetch('data/latest.json', { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error('latest.json ' + r.status); return r.json(); }),
    fetch('data/terrain.json').then(r => { if (!r.ok) throw new Error('terrain.json ' + r.status); return r.json(); }),
    fetch('data/terrain.bin').then(r => { if (!r.ok) throw new Error('terrain.bin ' + r.status); return r.arrayBuffer(); })
  ]).then(init).catch(err => { $('#sub').textContent = 'Could not load data: ' + err.message; });

  function init(res) {
    const latest = res[0], meta = res[1], terr = E.decodeTerrain(res[2], meta);
    const rows = meta.rows, cols = meta.cols, n = rows * cols;
    const latmin = meta.bounds[0][0], lonmin = meta.bounds[0][1], latmax = meta.bounds[1][0], lonmax = meta.bounds[1][1];
    const sinD = Math.sin(2 * Math.PI * latest.doy / 365.25), cosD = Math.cos(2 * Math.PI * latest.doy / 365.25);
    const TR = latest.training_range || {};

    function inp(t) {
      const ok = latest[t] && latest[t].status === 'ok', i = (latest.inputs && latest.inputs[t]) || {};
      return { izgF: ok ? latest.izg[t + '_f'] : 32, wind: i.wind_kt != null ? i.wind_kt : 3, clr: i.clear_frac != null ? i.clear_frac : 0.5 };
    }
    const defaults = { dtrF: latest.inputs.dtr_c * 1.8, tmax: inp('tmax'), tmin: inp('tmin') };
    const state = { target: 'tmax', mode: 'smooth', opacity: 0.85, full: false, dtrF: defaults.dtrF, tmax: Object.assign({}, defaults.tmax), tmin: Object.assign({}, defaults.tmin) };

    /* ---- header ---- */
    const err = t => (latest[t] && latest[t].typical_error_f != null) ? '±' + latest[t].typical_error_f : '?';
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
    map.fitBounds(bounds, { padding: [8, 8] });
    map.attributionControl.addAttribution('Data compiled and map created by Aaron Perry (<a href="https://aaronperry-dev.github.io">aaronperry-dev.github.io</a>)');

    /* ---- temperature overlay: one canvas pixel per 10 m grid cell, drawn unsmoothed ---- */
    const canvas = document.createElement('canvas'); canvas.width = cols; canvas.height = rows;
    const ctx = canvas.getContext('2d'), img = ctx.createImageData(cols, rows);
    const overlay = L.imageOverlay(canvas.toDataURL(), bounds, { opacity: state.opacity, className: 'pix', interactive: false }).addTo(map);
    const izg = L.circleMarker(meta.izg, { radius: 6, color: '#000', weight: 2, fillColor: '#fff', fillOpacity: 1 })
      .bindTooltip('IZG — Fryeburg airport (reference station)').addTo(map);
    L.control.layers(base, { 'Temperature grid (10 m cells)': overlay, 'IZG station': izg }, { position: 'topright' }).addTo(map);

    /* ---- compute + render ---- */
    let cur = null, pending = false;
    function render() {
      const i = state[state.target];
      const sc = { dtr: (state.dtrF / 1.8 - 10) / 10, wnd: i.wind / 5, clr: i.clr, s1: sinD, c1: cosD };
      let off;
      try { off = E.offsetC(latest.model[state.target].coef, terr, sc, n); }
      catch (e) { $('#sub').textContent = e.message; return; }
      const t = E.tempF(off, (i.izgF - 32) / 1.8, terr.z, n);
      cur = { t: t, off: off };
      E.fillRGBA(t, state.mode, img.data);
      ctx.putImageData(img, 0, 0);
      overlay.setUrl(canvas.toDataURL('image/png'));
      const st = E.stats(t);
      $('#areaRange').textContent = NAME[state.target] + ' across area: ' + st.min.toFixed(1) + '–' + st.max.toFixed(1) + ' °F';
      drawLegend(st); drawWarn();
    }
    function schedule() { if (pending) return; pending = true; setTimeout(function () { pending = false; render(); }, 80); }

    /* ---- readout (hover on desktop, tap on touch) ---- */
    const info = L.control({ position: 'topleft' });
    info.onAdd = function () { const d = L.DomUtil.create('div', 'box'); d.id = 'readout'; d.textContent = 'Hover or tap the map for a cell value'; return d; };
    info.addTo(map);
    function readout(ll) {
      const c = Math.floor((ll.lng - lonmin) / (lonmax - lonmin) * cols), r = Math.floor((latmax - ll.lat) / (latmax - latmin) * rows);
      const el = $('#readout');
      if (!cur || r < 0 || r >= rows || c < 0 || c >= cols) { el.textContent = 'Outside the 6 km analysis area'; return; }
      const k = r * cols + c, v = cur.t[k];
      if (v !== v) { el.textContent = 'Outside the 6 km analysis area'; return; }
      const d = cur.off[k] * 1.8, z = terr.z[k];
      el.innerHTML = '<b>' + NAME[state.target] + ' ' + v.toFixed(1) + ' °F</b> (' + (d >= 0 ? '+' : '') + d.toFixed(1) + ' vs IZG)<br>elev ' + z.toFixed(0) + ' m / ' + (z * 3.28084).toFixed(0) + ' ft';
    }
    map.on('mousemove', function (e) { readout(e.latlng); });
    map.on('click', function (e) { readout(e.latlng); });

    /* ---- legend (WPC ramp) ---- */
    const legend = L.control({ position: 'bottomright' });
    legend.onAdd = function () { const d = L.DomUtil.create('div', 'box legend'); d.id = 'legend'; L.DomEvent.disableClickPropagation(d); return d; };
    legend.addTo(map);
    function drawLegend(st) {
      const lo = E.binIndex(st.min), hi = E.binIndex(st.max);
      const a = state.full ? 0 : Math.max(0, lo - 2), b = state.full ? E.NB - 1 : Math.min(E.NB - 1, hi + 2);
      let h = '<div class="lt">°F (WPC ramp' + (state.mode === 'smooth' ? ', smoothed' : '') + ')</div>';
      for (let k = b; k >= a; k--) {
        h += '<div class="lr' + (k >= lo && k <= hi ? ' on' : '') + '"><i style="background:' + E.RAMP_HEX[k] + '"></i>' + E.binLabel(k) + '</div>';
      }
      h += '<label class="lf"><input type="checkbox" id="fullramp"' + (state.full ? ' checked' : '') + '> full ramp</label>';
      $('#legend').innerHTML = h;
      $('#fullramp').onchange = function (e) { state.full = e.target.checked; drawLegend(st); };
    }

    /* ---- control panel ---- */
    const panel = L.control({ position: 'bottomleft' });
    panel.onAdd = function () {
      const d = L.DomUtil.create('div', 'box panel');
      d.innerHTML =
        '<div class="row seg"><label><input type="radio" name="tgt" value="tmax" checked> Tmax <small>(16–22Z)</small></label><label><input type="radio" name="tgt" value="tmin"> Tmin <small>(08–12Z)</small></label></div>' +
        '<div class="row seg"><label><input type="radio" name="mode" value="smooth" checked> Smooth</label><label><input type="radio" name="mode" value="nws"> 5 °F bins</label></div>' +
        '<div class="row">Opacity <input id="op" type="range" min="10" max="100" value="85"></div>' +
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
    $('#op').addEventListener('input', function (e) { state.opacity = e.target.value / 100; overlay.setOpacity(state.opacity); });
    document.querySelectorAll('input[name=tgt]').forEach(function (el) { el.addEventListener('change', function () { state.target = el.value; syncSliders(); render(); }); });
    document.querySelectorAll('input[name=mode]').forEach(function (el) { el.addEventListener('change', function () { state.mode = el.value; render(); }); });
    $('#reset').addEventListener('click', function () {
      state.dtrF = defaults.dtrF; state.tmax = Object.assign({}, defaults.tmax); state.tmin = Object.assign({}, defaults.tmin); syncSliders(); render();
    });

    syncSliders(); render();
    if (window.innerWidth < 700) $('#legend').classList.add('compact');
    window.__map = { map: map, state: state, render: render };   // handy for debugging / tests
  }
})();
