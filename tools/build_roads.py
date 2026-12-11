#!/usr/bin/env python3
"""Build docs/data/roads_major.json and roads_minor.json from OpenStreetMap (Overpass API) for the model domain.

Runs on the GitHub Actions runner (the workflow calls it once, when the files are missing, or on a manual run with "rebuild roads").
Needs only `requests`.  OpenStreetMap data (c) OpenStreetMap contributors, ODbL.

Way format (what docs/basemap.js reads):  [class, name, [refs], [x0, y0, dx, dy, dx, dy, ...]]
  class 0 motorway, 1 trunk, 2 primary, 3 secondary, 4 tertiary, 5 unclassified (town roads), 6 residential
  coordinates in 1e-5 degrees (about 1 m), the first point absolute and the rest as deltas
Ways with the same name, refs and class that touch end to end are joined, so a road is labelled once per stretch instead of once per OSM segment.
"""
import json, math, sys, time
from pathlib import Path
import requests

S, W, N, E = 43.867238, -71.207886, 44.164335, -70.751953            # model domain (same box as tools/build_terrain_web.py)
PAD = 0.02                                                              # a little beyond the box so roads do not stop at its edge
OUT = Path(__file__).resolve().parent.parent / "docs" / "data"
CLASSES = ["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential"]
TOL_M = 2.5                                                             # Douglas-Peucker tolerance
SERVERS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]


def query():
    hw = "|".join(CLASSES + [c + "_link" for c in CLASSES[:5]])
    q = (f'[out:json][timeout:180];way["highway"~"^({hw})$"]["access"!~"^(private|no)$"]'
         f'({S - PAD},{W - PAD},{N + PAD},{E + PAD});out geom tags;')
    last = None
    for attempt in range(6):
        url = SERVERS[attempt % len(SERVERS)]
        try:
            r = requests.post(url, data={"data": q}, timeout=240, headers={"User-Agent": "east-fryeburg-temp-map/1.0 (github pages project)"})
            if r.status_code == 200:
                return r.json()
            last = f"{url} -> HTTP {r.status_code}"
        except requests.RequestException as e:
            last = f"{url} -> {e}"
        print("Overpass retry:", last, file=sys.stderr)
        time.sleep(20 * (attempt + 1))
    raise SystemExit("Overpass failed: " + str(last))


def dp(pts, tol):
    """Douglas-Peucker on (x, y) in metres."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts); keep[0] = keep[-1] = True; stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop(); (x1, y1), (x2, y2) = pts[a], pts[b]; dx, dy = x2 - x1, y2 - y1; L = math.hypot(dx, dy) or 1e-9
        far, fi = 0.0, -1
        for i in range(a + 1, b):
            d = abs((pts[i][0] - x1) * dy - (pts[i][1] - y1) * dx) / L
            if d > far: far, fi = d, i
        if far > tol:
            keep[fi] = True; stack += [(a, fi), (fi, b)]
    return [p for p, k in zip(pts, keep) if k]


def klass(tags):
    h = tags.get("highway", "").replace("_link", "")
    return CLASSES.index(h) if h in CLASSES else None


def refs_of(tags):
    out = []
    for r in tags.get("ref", "").split(";"):
        r = r.strip()
        if r and r not in out: out.append(r)
    return out


def join(ways):
    """Greedy end-to-end joining of ways that share class, name and refs."""
    groups = {}
    for w in ways: groups.setdefault((w["c"], w["name"], tuple(w["refs"])), []).append(w["pts"])
    out = []
    for (c, name, refs), lines in groups.items():
        ends = {}
        for i, l in enumerate(lines):
            for e in (l[0], l[-1]): ends.setdefault(e, []).append(i)
        used = [False] * len(lines)
        for i in range(len(lines)):
            if used[i]: continue
            used[i] = True; chain = list(lines[i]); grew = True
            while grew:
                grew = False
                for end in (chain[-1], chain[0]):
                    for j in ends.get(end, []):
                        if used[j]: continue
                        used[j] = True; l = lines[j]
                        if end == chain[-1]: chain = chain + (l[1:] if l[0] == end else l[::-1][1:])
                        else: chain = (l[::-1][:-1] if l[-1] == end else l[:-1]) + chain
                        grew = True; break
                    if grew: break
            out.append(dict(c=c, name=name, refs=list(refs), pts=chain))
    return out


def encode(pts):
    flat = []; px = py = 0
    for i, (lon, lat) in enumerate(pts):
        x, y = round(lon * 1e5), round(lat * 1e5)
        flat += [x, y] if i == 0 else [x - px, y - py]; px, py = x, y
    return flat


def main():
    data = query(); ways = []
    k = math.cos(math.radians((S + N) / 2))
    for el in data.get("elements", []):
        g = el.get("geometry"); c = klass(el.get("tags", {}))
        if c is None or not g or len(g) < 2: continue
        t = el["tags"]; pts = [(round(p["lon"], 5), round(p["lat"], 5)) for p in g]
        ways.append(dict(c=c, name=t.get("name", ""), refs=refs_of(t), pts=pts))
    ways = join(ways)
    major, minor = [], []
    for w in ways:
        xy = [(lon * 111320 * k, lat * 110540) for lon, lat in w["pts"]]
        keep = dp(xy, TOL_M); idx = {p: i for i, p in enumerate(xy)}
        pts = [w["pts"][idx[p]] for p in keep]
        if len(pts) < 2: continue
        (major if w["c"] <= 4 else minor).append([w["c"], w["name"], w["refs"], encode(pts)])
    OUT.mkdir(parents=True, exist_ok=True)
    for name, rows in (("roads_major.json", major), ("roads_minor.json", minor)):
        (OUT / name).write_text(json.dumps({"v": 1, "ways": rows}, separators=(",", ":"), ensure_ascii=False))
        print(name, len(rows), "ways", (OUT / name).stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main()
