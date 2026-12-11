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

  const BM = window.BM = { data: null, instances: [] };          // data (and roads) are shared; each map gets its own canvas through BM.attach(map)
  BM.redrawAll = function () { BM.instances.forEach(function (i) { i.redraw(); }); };
  BM.load = function (url) {
    return fetch(url).then(function (r) { if (!r.ok) throw new Error('basemap.json ' + r.status); return r.json(); }).then(function (d) {
      const pt = function (lat, lon) { return [(lon + 180) / 360, mercY(lat)]; };
      BM.data = {
        coast: d.coast.map(toWorld), states: d.states.map(toWorld), border: d.border.map(toWorld), counties: d.counties.map(toWorld),
        places: d.places.map(function (p) { return { name: p[0], p: pt(p[1], p[2]), z: p[3], rank: p[4] }; }),
        regions: d.regions.map(function (p) { return { name: p[0], p: pt(p[1], p[2]) }; }),
        water: d.water.map(function (p) { return { name: p[0], p: pt(p[1], p[2]), z: p[3], size: p[4] }; })
      };
      BM.redrawAll();
    });
  };

  function geom(map, c, pad) {
    const size = map.getSize(), px = Math.round(size.x * pad), py = Math.round(size.y * pad), dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const W = size.x + 2 * px, H = size.y + 2 * py, tl = map.containerPointToLayerPoint([-px, -py]), cw = Math.round(W * dpr), ch = Math.round(H * dpr);
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }          // only reallocate the bitmap when the size changes
    c.style.width = W + 'px'; c.style.height = H + 'px';
    L.DomUtil.setPosition(c, tl);
    const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const z = map.getZoom(), Sx = 256 * Math.pow(2, z), org = map.getPixelOrigin();
    return { ctx: ctx, W: W, H: H, Sx: Sx, ox: org.x + tl.x, oy: org.y + tl.y, z: z, dpr: dpr };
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

  function labels(g, boxes) {
    const ctx = g.ctx, z = g.z, d = BM.data;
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


  /* ---------------------------------------------------------------- roads: casing + fill by class, route shields, names along the road
     Data: OpenStreetMap highways (built by tools/build_roads.py into data/roads_major.json and roads_minor.json).  A way is
     [class, name, [refs], [x0, y0, dx, dy, ...]] with coordinates in 1e-5 degrees, delta coded.  Class: 0 motorway, 1 trunk, 2 primary,
     3 secondary, 4 tertiary, 5 unclassified (town road), 6 residential.                                                            */
  const CLS = [   // width px at zoom 10, fill, first zoom shown, first zoom for the name
    { w: 4.6, fill: '#f2a03c', zmin: 0, zname: 10.5 }, { w: 4.4, fill: '#f5b24d', zmin: 0, zname: 10.5 }, { w: 4.0, fill: '#f8d065', zmin: 0, zname: 10.5 },
    { w: 3.4, fill: '#ffffff', zmin: 9, zname: 11.5 }, { w: 2.8, fill: '#ffffff', zmin: 10, zname: 12 }, { w: 2.2, fill: '#f4f4f0', zmin: 11.5, zname: 13.5 }, { w: 2.0, fill: '#f4f4f0', zmin: 12, zname: 14 }];
  const FONT_R = '600 10.5px ' + FONT;

  function parseRef(r) {
    let m = /^I[ -]?(\d+[A-Z]?)$/.exec(r); if (m) return { t: 'I', n: m[1] };
    m = /^US[ -]?(\d+[A-Z]?)$/.exec(r); if (m) return { t: 'US', n: m[1] };
    m = /^(ME|NH|VT|MA)[ -]?(\d+[A-Z]?)$/.exec(r); if (m) return { t: 'ST', s: m[1], n: m[2] };
    return null;
  }
  function decodeRoads(j) {
    return j.ways.map(function (w) {
      const p = w[3], pts = []; let x = p[0], y = p[1]; pts.push([x / 1e5, y / 1e5]);
      for (let i = 2; i < p.length; i += 2) { x += p[i]; y += p[i + 1]; pts.push([x / 1e5, y / 1e5]); }
      const f = toWorld(pts); f.c = w[0]; f.name = w[1] || ''; f.sh = (w[2] || []).map(parseRef).filter(Boolean); f.refs = w[2] || [];
      return f;
    });
  }
  BM.roads = [];
  BM.loadRoads = function (urlMajor, urlMinor) {
    // The files only exist after the "Build roads" step has run once; if they are missing the page simply has no road layer.
    const one = function (u) { return fetch(u).then(function (r) { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); }).then(function (j) { BM.roads = BM.roads.concat(decodeRoads(j)); BM.roadsLoaded = true; BM.redrawAll(); }).catch(function () { }); };
    return Promise.all([one(urlMajor), one(urlMinor)]);
  };

  function screenPts(f, g) {          // screen polyline plus cumulative length
    const n = f.a.length / 2, xs = new Float64Array(n), ys = new Float64Array(n), cum = new Float64Array(n);
    for (let i = 0; i < n; i++) { xs[i] = f.a[2 * i] * g.Sx - g.ox; ys[i] = f.a[2 * i + 1] * g.Sx - g.oy; if (i) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]); }
    return { xs: xs, ys: ys, cum: cum, len: cum[n - 1], n: n };
  }
  function visibleRoads(g) {
    const z = g.z, m = 60, out = [];
    for (const f of BM.roads) {
      if (z < CLS[f.c].zmin) continue;
      if (f.u1 * g.Sx - g.ox < -m || f.u0 * g.Sx - g.ox > g.W + m || f.v1 * g.Sx - g.oy < -m || f.v0 * g.Sx - g.oy > g.H + m) continue;
      out.push(f);
    }
    return out;
  }
  function drawRoads(g) {
    const vis = visibleRoads(g), ctx = g.ctx, s = Math.max(0.75, Math.min(3.4, 1 + 0.28 * (g.z - 10)));
    for (let c = 6; c >= 0; c--) {
      const fs = vis.filter(function (f) { return f.c === c; }); if (!fs.length) continue;
      stroke(g, fs, { strokeStyle: 'rgba(35,35,35,0.78)', lineWidth: CLS[c].w * s + 1.9 });
      stroke(g, fs, { strokeStyle: CLS[c].fill, lineWidth: CLS[c].w * s });
    }
    g.vis = vis;
  }

  function shieldPath(ctx, x, y, w, h) {
    ctx.beginPath(); ctx.moveTo(x - w / 2, y - h / 2 + 4); ctx.quadraticCurveTo(x - w / 4, y - h / 2 - 1, x, y - h / 2 + 2); ctx.quadraticCurveTo(x + w / 4, y - h / 2 - 1, x + w / 2, y - h / 2 + 4);
    ctx.lineTo(x + w / 2, y + h / 8); ctx.quadraticCurveTo(x + w / 2, y + h / 2 - 3, x, y + h / 2); ctx.quadraticCurveTo(x - w / 2, y + h / 2 - 3, x - w / 2, y + h / 8); ctx.closePath();
  }
  function drawShield(ctx, sh, x, y) {          // simplified MUTCD route markers: Interstate (blue shield, red cap), US route (white shield), state route (white circle ME / rounded plate NH)
    ctx.font = '700 11px ' + FONT; const tw = ctx.measureText(sh.n).width; let w = Math.max(sh.t === 'ST' ? 20 : 22, tw + (sh.t === 'ST' ? 8 : 10)), h = sh.t === 'ST' ? 20 : 24;
    ctx.lineJoin = 'round'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (sh.t === 'I') {
      shieldPath(ctx, x, y, w, h); ctx.fillStyle = '#1b4f9c'; ctx.fill(); ctx.save(); shieldPath(ctx, x, y, w, h); ctx.clip(); ctx.fillStyle = '#c8102e'; ctx.fillRect(x - w / 2, y - h / 2, w, h * 0.33); ctx.restore();
      shieldPath(ctx, x, y, w, h); ctx.lineWidth = 1.6; ctx.strokeStyle = '#fff'; ctx.stroke(); ctx.fillStyle = '#fff'; ctx.fillText(sh.n, x, y + 3);
    } else if (sh.t === 'US') {
      shieldPath(ctx, x, y, w, h); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 1.8; ctx.strokeStyle = '#111'; ctx.stroke(); ctx.fillStyle = '#111'; ctx.fillText(sh.n, x, y + 1.5);
    } else {
      ctx.beginPath();
      if (sh.s === 'NH') { const r = 4, x0 = x - w / 2, y0 = y - h / 2 + 1, hh = h - 2; ctx.moveTo(x0 + r, y0); ctx.arcTo(x0 + w, y0, x0 + w, y0 + hh, r); ctx.arcTo(x0 + w, y0 + hh, x0, y0 + hh, r); ctx.arcTo(x0, y0 + hh, x0, y0, r); ctx.arcTo(x0, y0, x0 + w, y0, r); ctx.closePath(); }
      else {                                   // Maine: plain black-on-white marker (as in the Commons "Maine x.svg" set) - square for 1-2 digits (24x24 in), wider for 3 digits (30x24 in)
        const mw = sh.n.length >= 3 ? 28 : 22, mh = 22, r = 2.6, x0 = x - mw / 2, y0 = y - mh / 2; w = mw; h = mh;
        ctx.moveTo(x0 + r, y0); ctx.arcTo(x0 + mw, y0, x0 + mw, y0 + mh, r); ctx.arcTo(x0 + mw, y0 + mh, x0, y0 + mh, r); ctx.arcTo(x0, y0 + mh, x0, y0, r); ctx.arcTo(x0, y0, x0 + mw, y0, r); ctx.closePath();
      }
      ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = sh.s === 'NH' ? 1.6 : 2; ctx.strokeStyle = '#111'; ctx.stroke(); ctx.fillStyle = '#111'; ctx.fillText(sh.n, x, y + 0.5);
    }
    return { w: w, h: h };
  }
  function boxFree(boxes, r) { for (const b of boxes) if (r[0] < b[2] && r[2] > b[0] && r[1] < b[3] && r[3] > b[1]) return false; return true; }
  function pointAt(p, d) {          // position and heading at distance d along a screen polyline
    let i = 1; while (i < p.n - 1 && p.cum[i] < d) i++;
    const seg = p.cum[i] - p.cum[i - 1] || 1, t = (d - p.cum[i - 1]) / seg;
    return { x: p.xs[i - 1] + (p.xs[i] - p.xs[i - 1]) * t, y: p.ys[i - 1] + (p.ys[i] - p.ys[i - 1]) * t, i: i };
  }

  function annotateRoads(g, boxes) {
    const ctx = g.ctx, z = g.z, vis = g.vis || [], m = 30, placed = {};
    const inside = function (x, y) { return x > m && y > m && x < g.W - m && y < g.H - m; };
    // 1. route shields, larger roads first, repeated about every 330 px, never twice within 260 px of the same number
    if (z >= 10) {
      vis.slice().sort(function (a, b) { return a.c - b.c; }).forEach(function (f, fi) {
        if (!f.sh.length || f.c > 4) return;
        const p = screenPts(f, g); if (p.len < 40) return;
        for (let d = 40 + (fi * 53) % 160; d < p.len - 20; d += 330) {
          const q = pointAt(p, d); if (!inside(q.x, q.y)) continue;
          const sizes = f.sh.map(function (sh) { ctx.font = '700 11px ' + FONT; return (sh.t === 'ST' && sh.s !== 'NH') ? (sh.n.length >= 3 ? 28 : 22) : Math.max(22, ctx.measureText(sh.n).width + 10); }), tot = sizes.reduce(function (a, b) { return a + b + 2; }, -2);
          const r = [q.x - tot / 2 - 2, q.y - 14, q.x + tot / 2 + 2, q.y + 14];
          if (!boxFree(boxes, r)) continue;
          const key = f.sh.map(function (s) { return s.t + s.n; }).join('/'); let near = false;
          (placed[key] = placed[key] || []).forEach(function (o) { if (Math.hypot(o[0] - q.x, o[1] - q.y) < 260) near = true; });
          if (near) continue;
          let x = q.x - tot / 2; f.sh.forEach(function (sh, k) { drawShield(ctx, sh, x + sizes[k] / 2, q.y); x += sizes[k] + 2; });
          boxes.push(r); placed[key].push([q.x, q.y]);
        }
      });
    }
    // 2. road names, set along the road where it is straight enough, upright, one per ~420 px
    ctx.font = FONT_R; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; ctx.lineWidth = 3;
    const done = {};
    vis.slice().sort(function (a, b) { return a.c - b.c; }).forEach(function (f, fi) {
      const label = f.name || (f.c <= 4 ? f.refs[0] : ''); if (!label || z < CLS[f.c].zname) return;
      const p = screenPts(f, g), tw = ctx.measureText(label).width; if (p.len < tw + 30) return;
      for (let d = tw / 2 + 24 + (fi * 37) % 120; d < p.len - tw / 2 - 12; d += Math.max(420, tw * 2.5)) {
        const a = pointAt(p, d - tw / 2), b = pointAt(p, d + tw / 2), c = pointAt(p, d);
        if (!inside(c.x, c.y)) continue;
        const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1; let dev = 0;
        for (let i = a.i; i < b.i; i++) dev = Math.max(dev, Math.abs((p.xs[i] - a.x) * dy - (p.ys[i] - a.y) * dx) / L);
        if (dev > 5 || L < tw * 0.9) continue;          // bend too sharp for the text
        let ang = Math.atan2(dy, dx); if (ang > Math.PI / 2) ang -= Math.PI; else if (ang < -Math.PI / 2) ang += Math.PI;
        const hw = tw / 2 + 3, hh = 8, ex = Math.abs(Math.cos(ang)) * hw + Math.abs(Math.sin(ang)) * hh, ey = Math.abs(Math.sin(ang)) * hw + Math.abs(Math.cos(ang)) * hh;
        const r = [c.x - ex, c.y - ey, c.x + ex, c.y + ey];
        if (!boxFree(boxes, r)) continue;
        const dkey = label + Math.round(c.x / 200) + ':' + Math.round(c.y / 200); if (done[dkey]) continue; done[dkey] = 1;
        ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(ang); ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.strokeText(label, 0, 0); ctx.fillStyle = '#1f2a33'; ctx.fillText(label, 0, 0); ctx.restore();
        boxes.push(r);
      }
    });
  }


  /* ---------- terrain contours (marching squares on the 10 m grid, in the browser) and peak names ---------- */
  const FTM = 3.28084;
  BM.terr = null; BM.peaks = [];
  BM.setTerrain = function (P, meta) { BM.terr = { P: P, meta: meta }; processPeaks(); BM.redrawAll(); };
  BM.loadPeaks = function (url) {
    return fetch(url, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('peaks ' + r.status); return r.json(); }).then(function (d) {
      BM.peaksRaw = (d.peaks || []).map(function (p) { return { name: p[0], lat: p[1], lon: p[2], ele: p[3] }; }); processPeaks(); BM.redrawAll();
    }).catch(function () { });
  };
  function processPeaks() {                                 // elevation (ft) and local relief of each named peak, from the DEM
    if (!BM.terr || !BM.peaksRaw) return;
    const P = BM.terr.P, m = BM.terr.meta, S = m.bounds[0][0], W = m.bounds[0][1], N = m.bounds[1][0], Z = function (r, c) { return (r < 0 || c < 0 || r >= P.rows || c >= P.cols) ? NaN : P.z[r * P.cols + c] / P.zScale; };
    BM.peaks = [];
    BM.peaksRaw.forEach(function (p) {
      const r0 = Math.floor((N - p.lat) / m.dlat), c0 = Math.floor((p.lon - W) / m.dlon); if (r0 < 0 || c0 < 0 || r0 >= P.rows || c0 >= P.cols) return;
      let top = -1e9; for (let dr = -5; dr <= 5; dr++) for (let dc = -5; dc <= 5; dc++) { const v = Z(r0 + dr, c0 + dc); if (v > top) top = v; }
      let lo = top; for (let dr = -240; dr <= 240; dr += 6) for (let dc = -240; dc <= 240; dc += 6) { if (dr * dr + dc * dc > 240 * 240) continue; const v = Z(r0 + dr, c0 + dc); if (v < lo) lo = v; }
      const relief = top - lo, eleM = (p.ele != null && p.ele > 0) ? p.ele : top;
      BM.peaks.push({ name: p.name, p: [(p.lon + 180) / 360, mercY(p.lat)], ft: Math.round(eleM * FTM), relief: relief, minZ: relief >= 250 ? 9 : relief >= 150 ? 11 : relief >= 80 ? 13 : 15 });
    });
    BM.peaks.sort(function (a, b) { return b.ft - a.ft; });
  }

  function contours(g, cl) {
    const T = BM.terr; if (!T) return;
    const P = T.P, m = T.meta, ctx = g.ctx, Sx = g.Sx, ox = g.ox, oy = g.oy, N = m.bounds[1][0], W = m.bounds[0][1];
    const lonOf = function (x) { return (x + ox) / Sx * 360 - 180; }, latOf = function (y) { const v = (y + oy) / Sx; return Math.atan(Math.sinh(Math.PI * (1 - 2 * v))) * 180 / Math.PI; };
    let c0 = Math.max(1, Math.floor((lonOf(0) - W) / m.dlon) - 2), c1 = Math.min(P.cols - 2, Math.ceil((lonOf(g.W) - W) / m.dlon) + 2);
    let r0 = Math.max(1, Math.floor((N - latOf(0)) / m.dlat) - 2), r1 = Math.min(P.rows - 2, Math.ceil((N - latOf(g.H)) / m.dlat) + 2);
    if (c1 <= c0 || r1 <= r0) return;
    const pxCell = m.dlon / 360 * Sx; let s = Math.max(1, Math.round(4 / pxCell));
    while (((c1 - c0) / s + 1) * ((r1 - r0) / s + 1) > 450000) s++;
    const nc = Math.floor((c1 - c0) / s) + 1, nr = Math.floor((r1 - r0) / s) + 1, h = Math.max(1, Math.floor(s / 2)), zs = P.zScale, cols = P.cols, rows = P.rows;
    const v = new Float32Array(nr * nc), xs = new Float64Array(nc), ys = new Float64Array(nr);
    for (let j = 0; j < nc; j++) xs[j] = ((W + (c0 + j * s + 0.5) * m.dlon + 180) / 360) * Sx - ox;
    for (let i = 0; i < nr; i++) ys[i] = mercY(N - (r0 + i * s + 0.5) * m.dlat) * Sx - oy;
    for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) {                                        // 3x3 mean = low-pass before contouring
      const rc = r0 + i * s, cc = c0 + j * s; let sum = 0;
      for (let a = -1; a <= 1; a++) { const rr = Math.min(rows - 1, Math.max(0, rc + a * h)) * cols; for (let bq = -1; bq <= 1; bq++) sum += P.z[rr + Math.min(cols - 1, Math.max(0, cc + bq * h))]; }
      v[i * nc + j] = sum / (9 * zs) + 1e-3;
    }
    const tm = BM.tc = { nodes: 0 }; let tt = performance.now(); const tlap = function (k) { const n = performance.now(); tm[k] = +(n - tt).toFixed(1); tt = n; }; tlap('grid'); tm.n = nr * nc;
    const z = g.z, minorFt = z < 12 ? 0 : (z < 15 ? 40 : 20), majorFt = z < 15 ? 200 : 100, baseFt = minorFt || majorFt, iv = baseFt / FTM, ratio = Math.round(majorFt / baseFt);
    let vmin = 1e9, vmax = -1e9; for (let q = 0; q < v.length; q++) { const x = v[q]; if (x < vmin) vmin = x; if (x > vmax) vmax = x; }
    const kBase = Math.floor(vmin / iv) + 1, segs = new Array(Math.max(0, Math.floor(vmax / iv) - kBase + 1)), push = function (k, e1, e2) { let a = segs[k - kBase]; if (!a) segs[k - kBase] = a = []; a.push(e1, e2); };
    for (let i = 0; i < nr - 1; i++) for (let j = 0; j < nc - 1; j++) {
      const a = v[i * nc + j], b = v[i * nc + j + 1], c = v[(i + 1) * nc + j + 1], d = v[(i + 1) * nc + j];
      const lo = Math.min(a, b, c, d), hi = Math.max(a, b, c, d), kLo = Math.floor(lo / iv) + 1, kHi = Math.floor(hi / iv); if (kHi < kLo) continue;
      const T_ = (i * nc + j) * 2, R_ = (i * nc + j + 1) * 2 + 1, B_ = ((i + 1) * nc + j) * 2, L_ = (i * nc + j) * 2 + 1;
      for (let k = kLo; k <= kHi; k++) {
        const Lv = k * iv, cs = (a >= Lv ? 8 : 0) | (b >= Lv ? 4 : 0) | (c >= Lv ? 2 : 0) | (d >= Lv ? 1 : 0);
        switch (cs) {
          case 1: case 14: push(k, L_, B_); break; case 2: case 13: push(k, B_, R_); break; case 3: case 12: push(k, L_, R_); break;
          case 4: case 11: push(k, T_, R_); break; case 6: case 9: push(k, T_, B_); break; case 7: case 8: push(k, T_, L_); break;
          case 5: if ((a + b + c + d) / 4 >= Lv) { push(k, T_, L_); push(k, B_, R_); } else { push(k, T_, R_); push(k, L_, B_); } break;
          case 10: if ((a + b + c + d) / 4 >= Lv) { push(k, T_, R_); push(k, L_, B_); } else { push(k, T_, L_); push(k, B_, R_); } break;
        }
      }
    }
    tlap('march');
    const pt = function (e, Lv) {
      const id = e >> 1, i = Math.floor(id / nc), j = id % nc;
      if (e & 1) { const A = v[i * nc + j], B = v[(i + 1) * nc + j], t = (Lv - A) / (B - A); return [xs[j], ys[i] + t * (ys[i + 1] - ys[i])]; }
      const A = v[i * nc + j], B = v[i * nc + j + 1], t = (Lv - A) / (B - A); return [xs[j] + t * (xs[j + 1] - xs[j]), ys[i]];
    };
    const minor = new Path2D(), major = new Path2D(), minorW = z >= 15 ? 0.7 : 0.6;
    const A1 = new Int32Array(2 * nr * nc + 2).fill(-1), A2 = new Int32Array(2 * nr * nc + 2).fill(-1);
    segs.forEach(function (arr, kk) {
      if (!arr) return; const k = kk + kBase;
      const Lv = k * iv, isMajor = (k % ratio) === 0, path = isMajor ? major : minor, n = arr.length / 2, used = new Uint8Array(n);
      for (let q = 0; q < n; q++) for (let w = 0; w < 2; w++) { const e = arr[2 * q + w]; if (A1[e] < 0) A1[e] = q; else A2[e] = q; }
      for (let q0 = 0; q0 < n; q0++) {
        if (used[q0]) continue; used[q0] = 1;
        const fwd = [arr[2 * q0], arr[2 * q0 + 1]];
        for (let dir = 0; dir < 2; dir++) {
          let cur = dir === 0 ? fwd[fwd.length - 1] : fwd[0];
          for (;;) {
            let q = A1[cur]; if (q < 0 || used[q]) q = A2[cur]; if (q < 0 || used[q]) break;
            used[q] = 1; const nx = arr[2 * q] === cur ? arr[2 * q + 1] : arr[2 * q]; if (dir === 0) fwd.push(nx); else fwd.unshift(nx); cur = nx;
          }
        }
        const np = fwd.length; if (np < 3) continue;
        const px = new Float64Array(np), py = new Float64Array(np);
        for (let q = 0; q < np; q++) {                                    // edge -> interpolated crossing point
          const e = fwd[q], id = e >> 1, i0 = (id / nc) | 0, j0 = id - i0 * nc, A = v[i0 * nc + j0];
          if (e & 1) { const t = (Lv - A) / (v[(i0 + 1) * nc + j0] - A); px[q] = xs[j0]; py[q] = ys[i0] + t * (ys[i0 + 1] - ys[i0]); }
          else { const t = (Lv - A) / (v[i0 * nc + j0 + 1] - A); px[q] = xs[j0] + t * (xs[j0 + 1] - xs[j0]); py[q] = ys[i0]; }
        }
        path.moveTo(px[0], py[0]);
        if (z >= 15) { for (let q = 1; q < np - 1; q++) path.quadraticCurveTo(px[q], py[q], (px[q] + px[q + 1]) / 2, (py[q] + py[q + 1]) / 2); path.lineTo(px[np - 1], py[np - 1]); }
        else for (let q = 1; q < np; q++) path.lineTo(px[q], py[q]);
        if (isMajor && z >= 13) {                                          // elevation labels on index contours, spaced along long lines
          let len = 0; const cum = new Float64Array(np); for (let q = 1; q < np; q++) { len += Math.hypot(px[q] - px[q - 1], py[q] - py[q - 1]); cum[q] = len; }
          if (len > 150) for (let d = 70 + (k * 97) % 160; d < len - 40; d += 480) {
            let q = 1; while (q < np - 1 && cum[q] < d) q++; const t = (d - cum[q - 1]) / ((cum[q] - cum[q - 1]) || 1), x = px[q - 1] + (px[q] - px[q - 1]) * t, y = py[q - 1] + (py[q] - py[q - 1]) * t;
            const qa = Math.max(0, q - 3), qb = Math.min(np - 1, q + 2); let ang = Math.atan2(py[qb] - py[qa], px[qb] - px[qa]); if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
            cl.push({ x: x, y: y, ang: ang, text: Math.round(k * iv * FTM).toLocaleString('en-US') });
          }
        }
      }
      for (let q = 0; q < arr.length; q++) { A1[arr[q]] = -1; A2[arr[q]] = -1; }
    });
    tlap('chain');
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = minorW + 1.4; ctx.stroke(minor); ctx.lineWidth = 2.6; ctx.stroke(major);
    ctx.strokeStyle = 'rgba(122,74,29,0.75)'; ctx.lineWidth = minorW; ctx.stroke(minor);
    ctx.strokeStyle = 'rgba(105,58,18,0.95)'; ctx.lineWidth = 1.25; ctx.stroke(major);
    tlap('stroke');
  }
  function contourLabels(g, boxes, cl) {
    const ctx = g.ctx; ctx.font = '600 10px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    cl.forEach(function (c) {
      if (c.x < 25 || c.y < 25 || c.x > g.W - 25 || c.y > g.H - 25) return;
      const w = ctx.measureText(c.text).width + 4, r = [c.x - w / 2 - 2, c.y - 8, c.x + w / 2 + 2, c.y + 8]; if (!boxFree(boxes, r)) return;
      ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.ang); ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.strokeText(c.text, 0, 0); ctx.fillStyle = '#5b3410'; ctx.fillText(c.text, 0, 0); ctx.restore();
      boxes.push(r);
    });
  }
  function drawPeaks(g, boxes) {
    const ctx = g.ctx, z = g.z; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    BM.peaks.forEach(function (pk) {
      if (z < pk.minZ) return;
      const x = pk.p[0] * g.Sx - g.ox, y = pk.p[1] * g.Sx - g.oy; if (x < 12 || y < 12 || x > g.W - 12 || y > g.H - 12) return;
      ctx.font = 'italic 700 11.5px ' + FONT; const w1 = ctx.measureText(pk.name).width, ele = pk.ft.toLocaleString('en-US') + ' ft', showEle = z >= 12;
      ctx.font = '600 10px ' + FONT; const w2 = showEle ? ctx.measureText(ele).width : 0, w = Math.max(w1, w2), h = showEle ? 26 : 14, r = [x - 6, y - h / 2 - 3, x + 9 + w + 2, y + h / 2 + 3];
      if (!boxFree(boxes, r)) return;
      ctx.beginPath(); ctx.moveTo(x, y - 5.5); ctx.lineTo(x + 5, y + 3.5); ctx.lineTo(x - 5, y + 3.5); ctx.closePath(); ctx.fillStyle = '#4a2a0c'; ctx.fill(); ctx.lineWidth = 1.4; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.font = 'italic 700 11.5px ' + FONT; ctx.lineWidth = 3.4; ctx.strokeStyle = 'rgba(255,255,255,0.93)'; ctx.fillStyle = '#3a2108';
      const ty = showEle ? y - 6 : y; ctx.strokeText(pk.name, x + 9, ty); ctx.fillText(pk.name, x + 9, ty);
      if (showEle) { ctx.font = '600 10px ' + FONT; ctx.strokeText(ele, x + 9, y + 7); ctx.fillText(ele, x + 9, y + 7); }
      boxes.push(r);
    });
  }

  let queued = false;
  /* one instance per map: its own canvas and its own layer switches */
  BM.attach = function (map) {
    const inst = { map: map, cv: null, opt: { lines: true, labels: true, roads: false, contours: false, peaks: true }, dirty: false };
    inst.redraw = function () { if (!inst.cv || BM.hold) return; inst.dirty = true; BM.schedule(); };          // BM.hold: the twin map is being nudged by the pan/zoom link, repaint once at the end
    inst.layer = function (key) {
      return L.Layer.extend({
        onAdd: function () {
          if (!inst.cv) {
            if (!map.getPane('bnd')) { const p = map.createPane('bnd'); p.style.zIndex = 450; p.style.pointerEvents = 'none'; }
            inst.cv = document.createElement('canvas'); inst.cv.style.position = 'absolute'; inst.cv.style.pointerEvents = 'none'; map.getPane('bnd').appendChild(inst.cv);
            map.on('moveend resize zoomend', inst.redraw);
          }
          inst.opt[key] = true; inst.redraw();
        },
        onRemove: function () { inst.opt[key] = false; inst.redraw(); }
      });
    };
    BM.instances.push(inst);
    return inst;
  };
  /* all dirty maps repaint in ONE animation frame; maps showing the same view (the Tmax / Tmin twins) are painted once and copied */
  function paint(inst) {
    const g = geom(inst.map, inst.cv, 0.15), boxes = [], cl = [], o = inst.opt, T = BM.t = {}; let t = performance.now();
    const lap = function (k) { const n = performance.now(); T[k] = +(n - t).toFixed(1); t = n; };
    if (o.contours && BM.terr) contours(g, cl); lap('contours');
    if (o.roads && BM.roads.length) drawRoads(g); lap('roads');
    if (BM.data && o.lines) lines(g); lap('lines');
    if (BM.data && o.labels) labels(g, boxes); lap('labels');
    if (o.peaks && BM.peaks.length) drawPeaks(g, boxes); lap('peaks');
    if (o.roads && BM.roads.length) annotateRoads(g, boxes); lap('annotate');
    if (cl.length) contourLabels(g, boxes, cl); lap('clabels');
    BM.lastMs = Object.keys(T).reduce(function (s, k) { return s + T[k]; }, 0);
  }
  BM.schedule = function () {
    if (queued) return; queued = true;
    requestAnimationFrame(function () {
      queued = false; const groups = {};
      BM.instances.forEach(function (inst) {
        if (!inst.cv || !inst.dirty) return; inst.dirty = false;
        const s = inst.map.getSize(), c = inst.map.getCenter(), key = [s.x, s.y, inst.map.getZoom(), c.lat.toFixed(7), c.lng.toFixed(7), JSON.stringify(inst.opt)].join('|');
        (groups[key] = groups[key] || []).push(inst);
      });
      Object.keys(groups).forEach(function (k) {
        const list = groups[k], lead = list[0]; paint(lead);
        for (let q = 1; q < list.length; q++) {
          const f = list[q], g = geom(f.map, f.cv, 0.15), ctx = g.ctx; ctx.setTransform(1, 0, 0, 1, 0, 0);
          if (f.cv.width === lead.cv.width && f.cv.height === lead.cv.height) ctx.drawImage(lead.cv, 0, 0); else { f.dirty = true; paint(f); }
        }
      });
    });
  };
})();
