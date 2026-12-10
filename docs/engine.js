/* Model evaluation + colour ramp (no DOM; runs in browser and node). */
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
  const NB = RAMP.length;
  const CENTERS = RAMP.map((_, k) => -42.5 + 5 * k);

  function binIndex(vF) {
    return Math.min(NB - 1, Math.max(0, Math.floor((vF + 40) / 5) + 1));
  }
  function binLabel(k) {            // e.g. "35-40", "< -40", ">= 100"
    if (k === 0) return '< -40';
    if (k === NB - 1) return '≥ 100';
    return (-45 + 5 * k) + '–' + (-40 + 5 * k);
  }
  function smoothRGB(vF) {          // same ramp, linearly interpolated between bin centres
    if (vF <= CENTERS[0]) return RAMP[0];
    if (vF >= CENTERS[NB - 1]) return RAMP[NB - 1];
    const k = Math.min(NB - 2, Math.floor((vF - CENTERS[0]) / 5));
    const t = (vF - CENTERS[k]) / 5, a = RAMP[k], b = RAMP[k + 1];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  function colorFor(vF, mode) { return mode === 'smooth' ? smoothRGB(vF) : RAMP[binIndex(vF)]; }

  function decodeTerrain(buf, meta) {
    const n = meta.rows * meta.cols, i16 = new Int16Array(buf), out = {};
    meta.layers.forEach((L, k) => {
      const a = new Float32Array(n);
      for (let i = 0; i < n; i++) { const v = i16[k * n + i]; a[i] = v === meta.nodata ? NaN : v / L.scale; }
      out[L.name] = a;
    });
    return out;
  }

  /* offset (deg C) of every cell relative to IZG:  intercept + sum(coef * product of terms) */
  function offsetC(coef, terr, sc, n) {
    const out = new Float32Array(n).fill(coef.intercept);
    for (const k of Object.keys(coef)) {
      if (k === 'intercept') continue;
      let s = coef[k]; const arrs = [];
      for (const f of k.split(':')) {
        if (Object.prototype.hasOwnProperty.call(terr, f)) arrs.push(terr[f]);
        else if (Object.prototype.hasOwnProperty.call(sc, f)) s *= sc[f];
        else throw new Error('Model term not available in the browser: ' + f);
      }
      if (arrs.length === 0) { for (let i = 0; i < n; i++) out[i] += s; }
      else if (arrs.length === 1) { const a = arrs[0]; for (let i = 0; i < n; i++) out[i] += s * a[i]; }
      else { for (let i = 0; i < n; i++) { let p = s; for (let j = 0; j < arrs.length; j++) p *= arrs[j][i]; out[i] += p; } }
    }
    return out;
  }

  function tempF(off, refC, mask, n) {
    const t = new Float32Array(n);
    for (let i = 0; i < n; i++) t[i] = isNaN(mask[i]) ? NaN : (refC + off[i]) * 1.8 + 32;
    return t;
  }

  function fillRGBA(tF, mode, rgba) {
    for (let i = 0; i < tF.length; i++) {
      const v = tF[i], o = 4 * i;
      if (v !== v) { rgba[o + 3] = 0; continue; }
      const c = colorFor(v, mode);
      rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = 255;
    }
  }

  function stats(t) {
    let mn = Infinity, mx = -Infinity, s = 0, c = 0;
    for (let i = 0; i < t.length; i++) { const v = t[i]; if (v === v) { if (v < mn) mn = v; if (v > mx) mx = v; s += v; c++; } }
    return { min: mn, max: mx, mean: s / c };
  }

  return { RAMP, RAMP_HEX, NB, binIndex, binLabel, colorFor, decodeTerrain, offsetC, tempF, fillRGBA, stats };
});
