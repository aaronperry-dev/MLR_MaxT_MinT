/* Boundary lines and place names, drawn on one canvas above the temperature layer.
 * Same approach as the RRFS+HRRR Winter Weather Blender Tool: own vector data, no tiles, a strict line hierarchy
 * (national border > state > county, each with a pale casing so it reads on dark or light colours), and place names that are
 * placed greedily in priority order with halos, so a label that would overlap a more important one is dropped, never stacked.
 * Data: Natural Earth 1:10m (public domain; US county lines are Census Bureau data), place names from GeoNames (CC BY 4.0) and the
 * Census Bureau's places and New England towns (public domain). The file is the blender repo's basemap.json cropped to this region.
 */
(function () {
  'use strict';
  const FONT = '"Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';
  const T = {
    county: 'rgba(40,40,40,0.72)', countyCase: 'rgba(255,255,255,0.55)', state: 'rgba(20,20,20,0.9)', stateCase: 'rgba(255,255,255,0.65)',
    intl: '#111', intlCase: 'rgba(255,255,255,0.85)', coast: '#3b6c93', text: '#16212a', halo: 'rgba(255,255,255,0.92)', region: '#3d3a33', water: '#2f628d'
  };
  const mercY = function (lat) { const r = Math.max(-85, Math.min(85, lat)) * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2; };
  const toWorld = function (pts) {
    const a = new Float64Array(pts.length * 2); let u0 = 1, u1 = 0, v0 = 1, v1 = 0;
    for (let i = 0; i < pts.length; i++) {
      const u = (pts[i][0] + 180) / 360, v = mercY(pts[i][1]); a[2 * i] = u; a[2 * i + 1] = v;
      if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
    }
    return { a: a, u0: u0, u1: u1, v0: v0, v1: v1 };
  };

  const BM = window.BM = { data: null, map: null, cv: null, opt: { lines: true, labels: true }, onReady: null };
  BM.load = function (url) {
    return fetch(url).then(function (r) { if (!r.ok) throw new Error('basemap.json ' + r.status); return r.json(); }).then(function (d) {
      const pt = function (lat, lon) { return [(lon + 180) / 360, mercY(lat)]; };
      BM.data = {
        coast: d.coast.map(toWorld), states: d.states.map(toWorld), border: d.border.map(toWorld), counties: d.counties.map(toWorld),
        places: d.places.map(function (p) { return { name: p[0], p: pt(p[1], p[2]), z: p[3], rank: p[4] }; }),
        regions: d.regions.map(function (p) { return { name: p[0], p: pt(p[1], p[2]) }; }),
        water: d.water.map(function (p) { return { name: p[0], p: pt(p[1], p[2]), z: p[3], size: p[4] }; })
      };
      BM.redraw();
    });
  };

  function geom(c, pad) {
    const map = BM.map, size = map.getSize(), px = Math.round(size.x * pad), py = Math.round(size.y * pad), dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = size.x + 2 * px, H = size.y + 2 * py, tl = map.containerPointToLayerPoint([-px, -py]);
    c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.width = W + 'px'; c.style.height = H + 'px';
    L.DomUtil.setPosition(c, tl);
    const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const z = map.getZoom(), Sx = 256 * Math.pow(2, z), org = map.getPixelOrigin();
    return { ctx: ctx, W: W, H: H, Sx: Sx, ox: org.x + tl.x, oy: org.y + tl.y, z: z };
  }
  function trace(ctx, f, g) {
    const m = 40; if (f.u1 * g.Sx - g.ox < -m || f.u0 * g.Sx - g.ox > g.W + m || f.v1 * g.Sx - g.oy < -m || f.v0 * g.Sx - g.oy > g.H + m) return;
    const a = f.a, n = a.length / 2; let lx = 0, ly = 0;
    for (let i = 0; i < n; i++) {
      const x = a[2 * i] * g.Sx - g.ox, y = a[2 * i + 1] * g.Sx - g.oy;
      if (i === 0) { ctx.moveTo(x, y); lx = x; ly = y; continue; }
      if (i < n - 1 && Math.abs(x - lx) + Math.abs(y - ly) < 0.7) continue;
      ctx.lineTo(x, y); lx = x; ly = y;
    }
  }
  function stroke(g, feats, style) { g.ctx.beginPath(); feats.forEach(function (f) { trace(g.ctx, f, g); }); Object.assign(g.ctx, style, { lineJoin: 'round', lineCap: 'round' }); g.ctx.stroke(); }

  function lines(g) {
    const k = Math.min(5, Math.max(0, g.z - 7)), d = BM.data;          // line weights grow a little with zoom, then stop
    stroke(g, d.counties, { strokeStyle: T.countyCase, lineWidth: 2.6 + 0.2 * k }); stroke(g, d.counties, { strokeStyle: T.county, lineWidth: 1 + 0.12 * k });
    stroke(g, d.coast, { strokeStyle: T.coast, lineWidth: 1 });
    stroke(g, d.states, { strokeStyle: T.stateCase, lineWidth: 4.2 + 0.3 * k }); stroke(g, d.states, { strokeStyle: T.state, lineWidth: 1.8 + 0.2 * k });
    stroke(g, d.border, { strokeStyle: T.intlCase, lineWidth: 5.2 + 0.3 * k }); stroke(g, d.border, { strokeStyle: T.intl, lineWidth: 2.2 + 0.2 * k });
  }

  function labels(g) {
    const ctx = g.ctx, z = g.z, boxes = [], d = BM.data;
    const P = function (p) { return [p[0] * g.Sx - g.ox, p[1] * g.Sx - g.oy]; };
    const free = function (r) { for (const b of boxes) if (r[0] < b[2] && r[2] > b[0] && r[1] < b[3] && r[3] > b[1]) return false; return true; };
    const inside = function (r) { return r[0] > 4 && r[1] > 4 && r[2] < g.W - 4 && r[3] < g.H - 4; };
    ctx.lineJoin = 'round'; ctx.textBaseline = 'middle';
    const put = function (text, x, y, font, fill, o) {
      o = o || {}; ctx.font = font; if (o.spacing && 'letterSpacing' in ctx) ctx.letterSpacing = o.spacing + 'px';
      const w = ctx.measureText(text).width, hpx = +(/([\d.]+)px/.exec(font) || [0, 12])[1], ax = o.align === 'left' ? x : o.align === 'right' ? x - w : x - w / 2;
      const r = [ax - 3, y - hpx / 2 - 2, ax + w + 3, y + hpx / 2 + 2], ok = inside(r) && free(r);
      if (ok) { ctx.textAlign = 'left'; ctx.lineWidth = o.haloW || 3.2; ctx.strokeStyle = T.halo; ctx.strokeText(text, ax, y); ctx.fillStyle = fill; ctx.fillText(text, ax, y); boxes.push(r); }
      if (o.spacing && 'letterSpacing' in ctx) ctx.letterSpacing = '0px';
      return ok ? r : null;
    };
    if (z < 11) d.regions.forEach(function (r) { const p = P(r.p); put(r.name.toUpperCase(), p[0], p[1], '600 12px ' + FONT, T.region, { spacing: 2.5, haloW: 3.5 }); });
    d.water.forEach(function (w) { if (w.z <= z + 0.01) { const p = P(w.p); put(w.name, p[0], p[1], 'italic 500 12px ' + FONT, T.water, { spacing: 0.4, haloW: 3 }); } });
    // the file lists places by zoom, then size; capitals first, then in that order, so the larger name always wins a collision
    const pl = d.places.filter(function (c) { return c.z <= z + 0.01; }).sort(function (a, b) { return (a.rank === 0 ? -1 : 0) - (b.rank === 0 ? -1 : 0) || a.z - b.z; });
    for (const c of pl) {
      const p = P(c.p), big = c.z <= 8, cap = c.rank === 0;
      if (p[0] < -40 || p[0] > g.W + 40 || p[1] < -40 || p[1] > g.H + 40) continue;
      const font = (cap || big ? 700 : 500) + ' ' + (big ? 13 : 12) + 'px ' + FONT;
      const r = put(c.name, p[0] + 6, p[1] - 1, font, T.text, { align: 'left', haloW: 2.4 });
      if (r) {                                                    // marker only when the name found room: no orphan dots
        ctx.beginPath(); if (cap) ctx.rect(p[0] - 3, p[1] - 3, 6, 6); else ctx.arc(p[0], p[1], big ? 3 : 2.4, 0, 6.2832);
        ctx.fillStyle = cap ? T.text : '#fff'; ctx.fill(); ctx.lineWidth = 1.3; ctx.strokeStyle = T.text; ctx.stroke(); boxes.push([p[0] - 4, p[1] - 4, p[0] + 4, p[1] + 4]);
      }
    }
  }

  let queued = false;
  BM.redraw = function () {
    if (!BM.map || !BM.cv || queued) return; queued = true;
    requestAnimationFrame(function () {
      queued = false; const g = geom(BM.cv, 0.25);
      if (!BM.data) return;
      if (BM.opt.lines) lines(g);
      if (BM.opt.labels) labels(g);
    });
  };
  /* a Leaflet layer per feature group, so each appears in the layers control with its own tick box */
  BM.layer = function (key) {
    return L.Layer.extend({
      onAdd: function (map) {
        if (!BM.map) {
          BM.map = map;
          if (!map.getPane('bnd')) { const p = map.createPane('bnd'); p.style.zIndex = 450; p.style.pointerEvents = 'none'; }
          BM.cv = document.createElement('canvas'); BM.cv.style.position = 'absolute'; BM.cv.style.pointerEvents = 'none'; map.getPane('bnd').appendChild(BM.cv);
          map.on('moveend resize zoomend', BM.redraw);
        }
        BM.opt[key] = true; BM.redraw();
      },
      onRemove: function () { BM.opt[key] = false; BM.redraw(); }
    });
  };
})();
