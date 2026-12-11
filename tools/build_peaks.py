"""Named peaks from OpenStreetMap (Overpass) -> docs/data/peaks.json  {v:1, peaks:[[name, lat, lon, ele_m|null], ...]}.
Run on the GitHub runner (the build sandbox cannot reach Overpass). Significance (elevation, local relief) is worked out in the
browser from the 10 m DEM, so this file only needs every NAMED natural=peak (and volcano) inside the model domain."""
import json, re, sys, time, requests
from pathlib import Path

BBOX = (43.86, -71.21, 44.17, -70.75)            # S, W, N, E  (the model domain, a hair larger)
OUT = Path(__file__).resolve().parents[1] / "docs" / "data" / "peaks.json"
HOSTS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]
Q = '[out:json][timeout:90];(node["natural"~"^(peak|volcano)$"]["name"](%s,%s,%s,%s););out body;' % BBOX


def ele_m(v):
    if not v:
        return None
    m = re.match(r"\s*([0-9]+(?:[.,][0-9]+)?)\s*(m|ft|')?", v.replace(",", ""))
    if not m:
        return None
    x = float(m.group(1)); unit = (m.group(2) or "m")
    return round(x * 0.3048, 1) if unit in ("ft", "'") else round(x, 1)


def main():
    data = None
    for h in HOSTS:
        for attempt in range(3):
            try:
                r = requests.post(h, data={"data": Q}, timeout=120)
                if r.status_code == 200:
                    data = r.json(); break
            except Exception as e:
                print("overpass:", h, e)
            time.sleep(10 * (attempt + 1))
        if data:
            break
    if not data:
        sys.exit("Overpass unavailable - peaks.json not written")
    seen, peaks = [], []
    for el in sorted(data["elements"], key=lambda e: -(ele_m(e.get("tags", {}).get("ele")) or 0)):
        t = el.get("tags", {}); name = (t.get("name") or "").strip()
        if not name or el.get("lat") is None:
            continue
        if any(n == name and abs(a - el["lat"]) < 0.004 and abs(b - el["lon"]) < 0.004 for n, a, b in seen):     # same-name duplicates within ~400 m
            continue
        seen.append((name, el["lat"], el["lon"])); peaks.append([name, round(el["lat"], 5), round(el["lon"], 5), ele_m(t.get("ele"))])
    OUT.write_text(json.dumps({"v": 1, "peaks": peaks}, separators=(",", ":"), ensure_ascii=False))
    print(len(peaks), "peaks ->", OUT)


if __name__ == "__main__":
    main()
