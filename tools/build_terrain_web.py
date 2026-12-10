"""One-off terrain build for the web map. Downloads USGS 3DEP elevation for the whole map domain on a regular
lat/lon grid of ~10 m x 10 m cells, derives the two predictors the model uses, and packs them compactly:

    z     = elevation (m), lightly smoothed (gaussian sigma = 1 cell)         -> Int16 decimetres, row-delta coded, gzip
    hand  = height above the lowest point in a 2 km square (m)                -> Uint8 in 2 m steps, gzip

Needs: numpy, scipy, requests, rasterio, pyproj.   Run from the repo root:  python tools/build_terrain_web.py
(3DEP is fetched on a square-pixel 10 m UTM grid, then resampled; ~25 requests of ~2.5 MB.)"""
import gzip, json, sys, time
from pathlib import Path
import numpy as np, requests
from rasterio.io import MemoryFile
from pyproj import Transformer
from scipy.ndimage import gaussian_filter, minimum_filter, distance_transform_edt, map_coordinates

ROOT = Path(__file__).resolve().parents[1]
W, S, E, N = -71.207886, 43.867238, -70.751953, 44.164335        # map domain (west, south, east, north)
COLS, ROWS = 3650, 3304                                          # ~10 m x 10 m cells at 44 N
REF_Z, REF_HAND = 133.68762, 23.10584                            # IZG values used when the model was fitted
TILE = 800
URL = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
CACHE = Path("/tmp/terrain_tiles_utm"); CACHE.mkdir(exist_ok=True)
dlon, dlat = (E - W) / COLS, (N - S) / ROWS
RES = 10.0
to_utm = Transformer.from_crs("EPSG:4326", "EPSG:32619", always_xy=True)

def utm_extent():
    """UTM-19N box (snapped to the 10 m grid) that covers the lat/lon domain, with a small margin."""
    t = np.linspace(0, 1, 400)
    lon = np.concatenate([W + t * (E - W), W + t * (E - W), np.full_like(t, W), np.full_like(t, E)])
    lat = np.concatenate([np.full_like(t, S), np.full_like(t, N), S + t * (N - S), S + t * (N - S)])
    x, y = to_utm.transform(lon, lat)
    f = lambda v, fn: fn(v / RES) * RES
    return f(x.min() - 60, np.floor), f(x.max() + 60, np.ceil), f(y.min() - 60, np.floor), f(y.max() + 60, np.ceil)

def fetch(x0, y1, w, h, tag):
    """w x h cells of 10 m (UTM 19N, square pixels) whose top-left corner is (x0, y1)."""
    f = CACHE / f"{tag}.npy"
    if f.exists():
        return np.load(f)
    p = dict(bbox=f"{x0},{y1 - h*RES},{x0 + w*RES},{y1}", bboxSR=32619, imageSR=32619, size=f"{w},{h}", format="tiff",
             pixelType="F32", interpolation="RSP_BilinearInterpolation", f="image")
    for k in range(6):
        r = requests.get(URL, params=p, timeout=180)
        if r.status_code == 200 and r.headers.get("content-type", "").startswith("image"):
            break
        time.sleep(4 * (k + 1))
    r.raise_for_status()
    with MemoryFile(r.content) as mf, mf.open() as ds:
        a = ds.read(1).astype("float32")
    assert a.shape == (h, w), a.shape
    np.save(f, a)
    return a

def main():
    xmin, xmax, ymin, ymax = utm_extent()
    nx, ny = int(round((xmax - xmin) / RES)), int(round((ymax - ymin) / RES))
    print("UTM grid", nx, "x", ny, "cells")
    dem = np.empty((ny, nx), "float32")
    for i0 in range(0, ny, TILE):
        for j0 in range(0, nx, TILE):
            h, w = min(TILE, ny - i0), min(TILE, nx - j0)
            dem[i0:i0 + h, j0:j0 + w] = fetch(xmin + j0 * RES, ymax - i0 * RES, w, h, f"{i0}_{j0}")
        print("rows", i0, "done", flush=True)
    bad = (dem < -100) | (dem > 3000) | ~np.isfinite(dem)
    print("invalid cells: %.3f%%" % (100 * bad.mean()))
    if bad.any():
        idx = distance_transform_edt(bad, return_distances=False, return_indices=True)
        dem = dem[tuple(idx)]
    # predictors on the UTM grid, exactly as when the model was fitted
    zu = gaussian_filter(dem.astype("float64"), 1.0).astype("float32")
    hu = zu - minimum_filter(zu, size=201, mode="nearest")
    del dem
    # resample to the regular lat/lon grid used by the map (row-chunked to limit memory)
    zs = np.empty((ROWS, COLS), "float32"); hand = np.empty((ROWS, COLS), "float32")
    lons = W + (np.arange(COLS) + 0.5) * dlon
    for r0 in range(0, ROWS, 400):
        r1 = min(r0 + 400, ROWS)
        lats = N - (np.arange(r0, r1) + 0.5) * dlat
        LON, LAT = np.meshgrid(lons, lats)
        X, Y = to_utm.transform(LON, LAT)
        rc = [(ymax - Y) / RES - 0.5, (X - xmin) / RES - 0.5]
        zs[r0:r1] = map_coordinates(zu, rc, order=1, mode="nearest")
        hand[r0:r1] = map_coordinates(hu, rc, order=1, mode="nearest")
    print("elev %.0f-%.0f m | hand max %.0f m" % (zs.min(), zs.max(), hand.max()))

    zi = np.round(zs * 10).astype("int32"); assert np.abs(zi).max() < 32000
    d = zi.copy(); d[:, 1:] = zi[:, 1:] - zi[:, :-1]                                  # row-wise delta (smooth terrain -> tiny values)
    assert np.abs(d).max() < 32000
    hq = np.clip(np.round(hand / 2), 0, 255).astype("uint8")
    out = ROOT / "docs" / "data"; out.mkdir(parents=True, exist_ok=True)
    (out / "terrain_z.dat").write_bytes(gzip.compress(d.astype("<i2").tobytes(), 9))
    (out / "terrain_hand.dat").write_bytes(gzip.compress(hq.tobytes(), 9))
    json.dump(dict(rows=ROWS, cols=COLS, bounds=[[S, W], [N, E]], dlat=dlat, dlon=dlon, z_scale=10, hand_step=2,
                   ref_z=REF_Z, ref_hand=REF_HAND, izg=[43.99114, -70.94787],
                   train=dict(z=[75, 520], hand_max=160)), open(out / "terrain.json", "w"), indent=1)
    for n in ("terrain_z.dat", "terrain_hand.dat"):
        print(n, (out / n).stat().st_size // 1024, "KB")
    np.savez_compressed("/tmp/terrain_check.npz", zs=zs, hand=hand)                   # for validation only

if __name__ == "__main__":
    main()
