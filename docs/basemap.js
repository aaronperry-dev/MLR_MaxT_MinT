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
    const size = map.getSize(), px = Math.round(size.x * pad), py = Math.round(size.y * pad), dpr = Math.min(window.devicePixelRatio || 1, 2);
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

  let queued = false;
  /* one instance per map: its own canvas and its own layer switches */
  BM.attach = function (map) {
    const inst = { map: map, cv: null, opt: { lines: true, labels: true, roads: true }, queued: false };
    inst.redraw = function () {
      if (!inst.cv || inst.queued) return; inst.queued = true;
      requestAnimationFrame(function () {
        inst.queued = false; const g = geom(map, inst.cv, 0.25), boxes = [];
        if (inst.opt.roads && BM.roads.length) drawRoads(g);
        if (BM.data && inst.opt.lines) lines(g);
        if (BM.data && inst.opt.labels) labels(g, boxes);
        if (inst.opt.roads && BM.roads.length) annotateRoads(g, boxes);
      });
    };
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
})();
