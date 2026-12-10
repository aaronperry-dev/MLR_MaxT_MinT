"""One-off: resample the UTM-19N 10 m terrain grids (static/study_features.npz) onto a regular lat/lon grid
and pack them for the web map as Int16 (docs/data/terrain.bin + terrain.json).
Needs: numpy, scipy, pyproj.   Run from the repo root:  python tools/build_terrain_web.py"""
import json
from pathlib import Path
import numpy as np
from pyproj import Transformer
from scipy.ndimage import map_coordinates

ROOT = Path(__file__).resolve().parents[1]
RES, HALF, N_OUT = 10.0, 3000.0, 640
LAYERS = [("dz", 1000), ("dhand", 1000), ("z", 10)]            # (name, int16 scale)
NODATA = -32768

st = np.load(ROOT / "static" / "study_features.npz")
clat, clon = map(float, st["center"]); rlat, rlon = map(float, st["ref"])
to_utm = Transformer.from_crs("EPSG:4326", "EPSG:32619", always_xy=True)
to_ll = Transformer.from_crs("EPSG:32619", "EPSG:4326", always_xy=True)

x, y = to_utm.transform(clon, clat)
x0, y0 = round(x / RES) * RES, round(y / RES) * RES                # same 10 m snap used when the DEM was fetched
corners = [to_ll.transform(x0 + sx * HALF, y0 + sy * HALF) for sx in (-1, 1) for sy in (-1, 1)]
lonmin, lonmax = min(c[0] for c in corners), max(c[0] for c in corners)
latmin, latmax = min(c[1] for c in corners), max(c[1] for c in corners)

lats = latmax - (np.arange(N_OUT) + 0.5) * (latmax - latmin) / N_OUT      # row 0 = north
lons = lonmin + (np.arange(N_OUT) + 0.5) * (lonmax - lonmin) / N_OUT
LON, LAT = np.meshgrid(lons, lats)
X, Y = to_utm.transform(LON, LAT)
col = (X - (x0 - HALF)) / RES - 0.5
row = ((y0 + HALF) - Y) / RES - 0.5
n_src = st["z"].shape[0]
inside = (row >= -0.5) & (row <= n_src - 0.5) & (col >= -0.5) & (col <= n_src - 0.5)

buf = []
for name, scale in LAYERS:
    v = map_coordinates(st[name].astype("float64"), [row, col], order=1, mode="nearest")
    q = np.round(v * scale)
    assert np.nanmax(np.abs(q[inside])) < 32000, name
    q = np.where(inside, q, NODATA).astype("<i2")
    buf.append(q)
out = ROOT / "docs" / "data"; out.mkdir(parents=True, exist_ok=True)
np.concatenate([b.ravel() for b in buf]).tofile(out / "terrain.bin")
json.dump(dict(rows=N_OUT, cols=N_OUT, bounds=[[latmin, lonmin], [latmax, lonmax]], nodata=NODATA,
               layers=[dict(name=n, scale=s) for n, s in LAYERS], izg=[rlat, rlon], center=[clat, clon],
               utm=dict(x0=x0, y0=y0, half=HALF, res=RES)), open(out / "terrain.json", "w"), indent=1)
print("bounds", [[round(latmin, 5), round(lonmin, 5)], [round(latmax, 5), round(lonmax, 5)]],
      "| valid cells %.1f%%" % (100 * inside.mean()), "| bin KB", (out / "terrain.bin").stat().st_size // 1024)
