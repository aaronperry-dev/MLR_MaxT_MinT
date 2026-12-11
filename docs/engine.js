/* Model evaluation, colour ramp and tile rendering (no DOM; runs in browser and node). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Engine = factory();
})(typeof self !== 'undefined' ? self : this, function () {

  /* WPC maximum-temperature ramp (sampled from the WPC legend). Cold -> hot.
     RAMP[0] is "< -40 F"; RAMP[k] covers [-45+5k, -40+5k) F for k = 1..28; RAMP[29] is ">= 100 F". */
  const RAMP_HEX = [
    '#ff71de', '#ffbee7', '#ffffff', '#d6dbe7', '#bdbede', '#9c9ac6', '#7369ad', '#52288c', '#10007b', '#103c9c',
    '#0065c6', '#299eff', '#4ac7ff', '#73d7ff', '#adffff', '#31cfc6', '#009a94', '#10555a', '#086d29', '#31a252',
    '#73c373', '#a5d79c', '#d6ffbd', '#ffffb5', '#ffeb9c', '#ffcf73', '#ffae29', '#ff8e39', '#ff4d29', '#e71818'
  ];
  const RAMP = RAMP_HEX.map(h => [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16)));
  const NB = RAMP.length, CENTERS = RAMP.map((_, k) => -42.5 + 5 * k);
  const LUT_OFF = 80;                                   // lut index = floor(u) + 80  (u in deg F)

  function binIndex(vF) { return Math.min(NB - 1, Math.max(0, Math.floor((vF + 40) / 5) + 1)); }
  function binLabel(k) {
    if (k === 0) return '< -40';
    if (k === NB - 1) return '≥ 100';
    return (-45 + 5 * k) + '–' + (-40 + 5 * k);
  }
  function smoothRGB(vF) {          // the same ramp, linearly interpolated between bin centres
    if (vF <= CENTERS[0]) return RAMP[0];
    if (vF >= CENTERS[NB - 1]) return RAMP[NB - 1];
    const k = Math.min(NB - 2, Math.floor((vF - CENTERS[0]) / 5)), t = (vF - CENTERS[k]) / 5, a = RAMP[k], b = RAMP[k + 1];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  function pack(rgb, a) { return (((a << 24) | (Math.round(rgb[2]) << 16) | (Math.round(rgb[1]) << 8) | Math.round(rgb[0])) >>> 0); }

  /* Continuous colour: the WPC ramp interpolated between bin centres, looked up in 0.1 F steps (no banding).
     index = floor((u + 80) * 10), u in F, so the table spans -80 .. 124.8 F */
  const LUT_N = 2048;
  function lutIndex(u) { const i = Math.floor((u + LUT_OFF) * 10); return i < 0 ? 0 : (i > LUT_N - 1 ? LUT_N - 1 : i); }
  function makeLUT(dimAlpha) {
    const on = new Uint32Array(LUT_N), dim = new Uint32Array(LUT_N);
    for (let i = 0; i < LUT_N; i++) { const rgb = smoothRGB(i / 10 - LUT_OFF + 0.05); on[i] = pack(rgb, 255); dim[i] = pack(rgb, dimAlpha); }
    return { on: on, dim: dim };
  }

  /* ---- terrain ---- */
  function decodeZ(buf, rows, cols) {        // row-wise delta -> Int16 decimetres
    const d = new Int16Array(buf), z = new Int16Array(rows * cols);
    for (let r = 0; r < rows; r++) { let acc = 0; const o = r * cols; for (let c = 0; c < cols; c++) { acc += d[o + c]; z[o + c] = acc; } }
    return z;
  }

  /* ---- model: polynomial in the two terrain predictors, regime terms folded into the coefficients ---- */
  function compileModel(coef, sc) {
    const C = new Float64Array(9);                              // index a*3 + b  <->  dz^a * dhand^b
    for (const k of Object.keys(coef)) {
      if (k === 'intercept') { C[0] += coef[k]; continue; }
      let s = coef[k], a = 0, b = 0;
      for (const f of k.split(':')) {
        if (f === 'dz') a++; else if (f === 'dhand') b++;
        else if (Object.prototype.hasOwnProperty.call(sc, f)) s *= sc[f];
        else throw new Error('Model term not available in the browser: ' + f);
      }
      if (a > 2 || b > 2) throw new Error('Unsupported model term: ' + k);
      C[a * 3 + b] += s;
    }
    return C;
  }

  /* everything a pixel needs. P: {rows, cols, z, hand, zScale, handStep, refZ, refHand, trainZ0, trainZ1, trainH} */
  /* Tmin above the training stations: blend the regression with the free-air offset from the Gray (GYX) sounding. C.snd = {z0, step, off[], a, b} */
  function sndW(S, zm) { return zm <= S.a ? 0 : (zm >= S.b ? 1 : (zm - S.a) / (S.b - S.a)); }
  function sndOff(S, zm) { const f = (zm - S.z0) / S.step, n = S.off.length - 1; if (f <= 0) return S.off[0]; if (f >= n) return S.off[n]; const i = Math.floor(f), t = f - i; return S.off[i] * (1 - t) + S.off[i + 1] * t; }

  /* regression offset (C) at a given dz (per 100 m) and dh (per 50 m of height above the local low) */
  function regOff(C, dz, dh) { return C[0] + C[1] * dh + C[2] * dh * dh + dz * (C[3] + C[4] * dh + C[5] * dh * dh) + dz * dz * (C[6] + C[7] * dh + C[8] * dh * dh); }

  function cellValue(P, C, refC, idx) {
    const zm = P.z[idx] / P.zScale, hm = P.hand[idx] * P.handStep;
    const dz = (zm - P.refZ) / 100, dh = (hm - P.refHand) / 50, dz2 = dz * dz, dh2 = dh * dh;
    let off = C[0] + C[1] * dh + C[2] * dh2 + dz * (C[3] + C[4] * dh + C[5] * dh2) + dz2 * (C[6] + C[7] * dh + C[8] * dh2), w = 0;
    if (C.snd && zm > C.snd.a) { w = sndW(C.snd, zm); off = (1 - w) * off + w * sndOff(C.snd, zm); }
    return { w: w, vF: (refC + off) * 1.8 + 32, offC: off, zm: zm, hm: hm, inTrain: zm >= P.trainZ0 && zm <= P.trainZ1 && hm <= P.trainH };
  }

  function tileIndices(z, x, y, size, meta) {
    const n = size * Math.pow(2, z), rowIdx = new Int32Array(size), colIdx = new Int32Array(size);
    const S = meta.bounds[0][0], W = meta.bounds[0][1], N = meta.bounds[1][0];
    for (let i = 0; i < size; i++) {
      const ty = (y * size + i + 0.5) / n, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * ty))) * 180 / Math.PI;
      const r = Math.floor((N - lat) / meta.dlat); rowIdx[i] = (r < 0 || r >= meta.rows) ? -1 : r;
      const lon = (x * size + i + 0.5) / n * 360 - 180, c = Math.floor((lon - W) / meta.dlon); colIdx[i] = (c < 0 || c >= meta.cols) ? -1 : c;
    }
    return { rowIdx: rowIdx, colIdx: colIdx };
  }

  /* fill a size*size Uint32 buffer (ABGR) for one map tile */
  function renderTile(buf, ti, P, C, refC, mean, k, lut, dim) {
    const size = ti.rowIdx.length, cols = P.cols;
    const z = P.z, hand = P.hand, zs = P.zScale, hs = P.handStep, rz = P.refZ, rh = P.refHand, z0 = P.trainZ0, z1 = P.trainZ1, th = P.trainH;
    const c0 = C[0], c1 = C[1], c2 = C[2], c3 = C[3], c4 = C[4], c5 = C[5], c6 = C[6], c7 = C[7], c8 = C[8], S = C.snd || null, sa = S ? S.a : 1e9;
    let p = 0;
    for (let i = 0; i < size; i++) {
      const r = ti.rowIdx[i];
      for (let j = 0; j < size; j++, p++) {
        const c = ti.colIdx[j];
        if (r < 0 || c < 0) { buf[p] = 0; continue; }
        const idx = r * cols + c, zm = z[idx] / zs, hm = hand[idx] * hs;
        const dz = (zm - rz) / 100, dh = (hm - rh) / 50, dz2 = dz * dz, dh2 = dh * dh;
        let off = c0 + c1 * dh + c2 * dh2 + dz * (c3 + c4 * dh + c5 * dh2) + dz2 * (c6 + c7 * dh + c8 * dh2);
        if (zm > sa) { const w = sndW(S, zm); off = (1 - w) * off + w * sndOff(S, zm); }
        const v = (refC + off) * 1.8 + 32, u = mean + (v - mean) * k;
        const li = lutIndex(u);
        buf[p] = (dim && !(zm >= z0 && zm <= z1 && hm <= th)) ? lut.dim[li] : lut.on[li];
      }
    }
  }

  /* mean and robust (p1/p99) range over the whole domain, sampled every `stride` cells */
  function areaStats(P, C, refC, stride) {
    const NBIN = 4000, LO = -60, STEP = 0.05, h = new Int32Array(NBIN);
    for (let pass = 1; pass < 2; pass++) {
      let sum = 0, cnt = 0; h.fill(0);
      for (let r = 0; r < P.rows; r += stride) for (let c = 0; c < P.cols; c += stride) {
        const o = cellValue(P, C, refC, r * P.cols + c);
        if (pass === 0 && !o.inTrain) continue;
        sum += o.vF; cnt++;
        let b = Math.floor((o.vF - LO) / STEP); b = b < 0 ? 0 : (b >= NBIN ? NBIN - 1 : b); h[b]++;
      }
      if (cnt > 0) {
        const q = f => { let a = 0; const t = f * cnt; for (let b = 0; b < NBIN; b++) { a += h[b]; if (a >= t) return LO + b * STEP; } return LO + NBIN * STEP; };
        return { mean: sum / cnt, lo: q(0.01), hi: q(0.99), n: cnt };
      }
    }
    return { mean: 32, lo: 32, hi: 33, n: 0 };
  }

  return { RAMP, RAMP_HEX, NB, LUT_OFF, binIndex, binLabel, smoothRGB, lutIndex, makeLUT, decodeZ, compileModel, regOff, cellValue, tileIndices, renderTile, areaStats };
});
