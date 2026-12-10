#!/usr/bin/env python3
"""Daily terrain-adjusted Tmax/Tmin analysis for East Fryeburg, ME.

Pulls Fryeburg airport (IZG) observations from the Iowa Environmental Mesonet, computes the same
window extremes / regime inputs used to train the regression, applies the fitted equations to the
precomputed 10 m USGS 3DEP terrain grids, and writes maps + JSON into docs/ (for GitHub Pages).

    python predict_live.py                  # previous completed local (EST) day
    python predict_live.py --date 2026-12-08
"""
import argparse, datetime as dt, io, json, sys, time
from pathlib import Path

import numpy as np
import pandas as pd
import requests
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

ROOT = Path(__file__).resolve().parent
IEM = "https://mesonet.agron.iastate.edu"
STATION, NET = "IZG", "ME_ASOS"
TMIN_HOURS, TMAX_HOURS = range(8, 13), range(16, 23)      # UTC windows used in training
REG_HOURS = {"tmin": (0, 12), "tmax": (15, 22)}           # UTC hours averaged for wind / sky regime
MIN_HRS = {"tmax": 5, "tmin": 3}                          # distinct hours with obs required in window
CREDIT = "Data compiled and map created by Aaron Perry (aaronperry-dev.github.io)"


def get(url, **kw):
    for attempt in range(6):
        r = requests.get(url, timeout=120, **kw)
        if r.status_code == 200:
            return r
        time.sleep(15 * (attempt + 1))
    r.raise_for_status()


def fetch_obs(day):
    """IZG routine METAR + specials for the UTC date `day` (tmpf, sknt, skyc1)."""
    d2 = day + dt.timedelta(days=1)
    q = (f"station={STATION}&data=tmpf&data=sknt&data=skyc1&year1={day.year}&month1={day.month}&day1={day.day}"
         f"&year2={d2.year}&month2={d2.month}&day2={d2.day}&tz=Etc/UTC&format=onlycomma&latlon=no"
         "&missing=M&trace=T&direct=no&report_type=3&report_type=4")
    o = pd.read_csv(io.StringIO(get(f"{IEM}/cgi-bin/request/asos.py?{q}").text))
    o["time"] = pd.to_datetime(o.valid, utc=True)
    o["tmpf"] = pd.to_numeric(o.tmpf, errors="coerce")
    o["sknt"] = pd.to_numeric(o.sknt, errors="coerce")
    o["clear"] = o.skyc1.isin(["CLR", "SKC", "FEW"]).astype(float).where(o.skyc1.astype(str) != "M")
    o = o.drop_duplicates("time")
    o = o[o.time.dt.date == day].copy()
    o["hr"] = o.time.dt.hour
    return o


def window_extreme(o, hours, fn, min_hrs):
    w = o[o.hr.isin(list(hours))].dropna(subset=["tmpf"])
    if w.hr.nunique() < min_hrs:
        return None
    return (getattr(w.tmpf, fn)() - 32) / 1.8


def regime(o, tgt):
    a, b = REG_HOURS[tgt]
    w = o[(o.hr >= a) & (o.hr <= b)]
    return float(w.sknt.mean()), float(w.clear.mean())


def local_day_dtr_c(o, day):
    """IZG diurnal range (C) for the local standard-time day. IEM daily summary first, METAR fallback."""
    try:
        rows = get(f"{IEM}/api/1/daily.json", params=dict(network=NET, station=STATION, year=day.year)).json()["data"]
        r = [x for x in rows if x["date"] == day.isoformat()][0]
        if r["max_tmpf"] is not None and r["min_tmpf"] is not None:
            return (r["max_tmpf"] - r["min_tmpf"]) / 1.8, "iem_daily"
    except Exception:
        pass
    # fallback: LST day = 05Z(day) .. 05Z(day+1); needs the next UTC day too
    nxt = fetch_obs(day + dt.timedelta(days=1))
    both = pd.concat([o, nxt])
    lst = both[(both.time >= pd.Timestamp(day, tz="UTC") + pd.Timedelta(hours=5)) &
               (both.time < pd.Timestamp(day, tz="UTC") + pd.Timedelta(hours=29))].dropna(subset=["tmpf"])
    return (lst.tmpf.max() - lst.tmpf.min()) / 1.8, "metar_fallback"


def term_value(name, base):
    if ":" in name:
        a, b = name.split(":")
        return term_value(a, base) * term_value(b, base)
    if name not in base:
        sys.exit(f"model term '{name}' has no input available in predict_live.py")
    return base[name]


def offset_c(model, base):
    c = model["coef"]
    out = c["intercept"]
    for k, v in c.items():
        if k != "intercept":
            out = out + v * term_value(k, base)
    return out


def draw(tgt, field_f, z, ext, title, sub, out, izg_xy):
    fig, ax = plt.subplots(figsize=(7.2, 6.6), constrained_layout=True)
    mid = float(field_f.mean()); half = max(2.0, float(field_f.max() - field_f.min()) / 2)   # >=4 F colour span: tiny differences stay visually tiny
    im = ax.imshow(field_f, extent=ext, cmap="RdYlBu_r", vmin=mid - half, vmax=mid + half)
    n = z.shape[0]
    ax.contour(np.linspace(ext[0], ext[1], n), np.linspace(ext[3], ext[2], n), z,
               levels=range(100, 320, 20), colors="k", linewidths=0.3, alpha=0.5)
    if izg_xy and ext[0] <= izg_xy[0] <= ext[1] and ext[2] <= izg_xy[1] <= ext[3]:
        ax.plot(*izg_xy, marker="*", color="k", ms=11, mfc="white")
        ax.annotate("IZG", izg_xy, textcoords="offset points", xytext=(7, 5), fontsize=9)
    ax.set_xlabel("km east of centre"); ax.set_ylabel("km north of centre")
    ax.set_title(f"{title}\n{sub}", fontsize=10)
    plt.colorbar(im, ax=ax, shrink=0.82, label="°F")
    fig.text(0.5, 0.003, CREDIT, ha="center", fontsize=8)
    fig.savefig(out, dpi=105, pil_kwargs={"quality": 88})
    plt.close(fig)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--date", help="local (EST) day to analyse, YYYY-MM-DD; default = previous completed day")
    ap.add_argument("--outdir", default=str(ROOT / "docs"))
    ap.add_argument("--plots", action="store_true", help="also write static JPEG maps (off by default; the web map renders in the browser)")
    a = ap.parse_args()
    out = Path(a.outdir) / "data"; out.mkdir(parents=True, exist_ok=True)
    if a.date:
        day = dt.datetime.strptime(a.date, "%Y-%m-%d").date()
    else:
        day = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=5)).date() - dt.timedelta(days=1)

    model = json.load(open(ROOT / "model.json"))
    st = np.load(ROOT / "static" / "study_features.npz")
    ext = [-3, 3, -3, 3]
    lat0, lon0 = st["center"]; rlat, rlon = st["ref"]
    izg_xy = ((rlon - lon0) * 111.32 * np.cos(np.radians(lat0)), (rlat - lat0) * 111.2)
    terr = {k: st[k] for k in ("dz", "dtpi_s", "dtpi_l", "dhand")}

    o = fetch_obs(day)
    dtr_c, dtr_src = local_day_dtr_c(o, day)
    doy = day.timetuple().tm_yday
    res = dict(date=day.isoformat(), generated_utc=dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%MZ"),
               doy=doy, izg={}, inputs={"dtr_c": round(dtr_c, 2), "dtr_source": dtr_src}, tmax=None, tmin=None,
               model={t: dict(coef=model[t]["coef"], rmse_c=model[t]["rmse_c"]) for t in ("tmax", "tmin")},
               training_range=dict(wind_kt=dict(tmax=[0.6, 10.5], tmin=[0.0, 7.6]), dtr_c=[5.0, 25.0]))
    for tgt, hours, fn in (("tmax", TMAX_HOURS, "max"), ("tmin", TMIN_HOURS, "min")):
        t_ref = window_extreme(o, hours, fn, MIN_HRS[tgt])
        wind, clr = regime(o, tgt)
        res["inputs"][tgt] = dict(wind_kt=round(wind, 1) if wind == wind else None, clear_frac=round(clr, 2) if clr == clr else None)
        if t_ref is None or wind != wind or clr != clr:
            res[tgt] = dict(status="insufficient_obs")
            continue
        base = dict(terr, dtr=(dtr_c - 10) / 10, wnd=wind / 5, clr=clr,
                    s1=np.sin(2 * np.pi * doy / 365.25), c1=np.cos(2 * np.pi * doy / 365.25))
        off = offset_c(model[tgt], base) * np.ones_like(terr["dz"])
        field_f = (t_ref + off) * 1.8 + 32
        res["izg"][tgt + "_c"] = round(t_ref, 2); res["izg"][tgt + "_f"] = round(t_ref * 1.8 + 32, 1)
        rm_f = model[tgt]["rmse_c"] * 1.8
        res[tgt] = dict(status="ok", offset_c=dict(mean=round(float(off.mean()), 2), min=round(float(off.min()), 2), max=round(float(off.max()), 2)),
                        temp_f=dict(mean=round(float(field_f.mean()), 1), min=round(float(field_f.min()), 1), max=round(float(field_f.max()), 1)),
                        typical_error_f=round(rm_f, 1))
        name = "Tmax (16–22Z window)" if tgt == "tmax" else "Tmin (08–12Z window)"
        if a.plots:
          draw(tgt, field_f, st["z"], ext, f"East Fryeburg, ME — estimated {name}, {day:%b %d %Y}",
               f"IZG {t_ref*1.8+32:.1f}°F + terrain/regime offset  |  typical error ±{rm_f:.1f}°F (RMSE)  |  wind {wind:.1f} kt, clear {clr:.0%}",
               out / f"{tgt}.jpg", izg_xy)
    res["notes"] = ["Terrain-adjusted estimate relative to IZG, not a measurement.",
                    "Windows are UTC-hour window extremes, not calendar-day extremes.",
                    "Trained on 16 MADIS stations, 48 days (Dec 2025 - Nov 2026), leave-one-station-out validated."]
    json.dump(res, open(out / "latest.json", "w"), indent=1)

    row = dict(date=res["date"], izg_tmax_c=res["izg"].get("tmax_c"), izg_tmin_c=res["izg"].get("tmin_c"),
               tmax_mean_f=(res["tmax"] or {}).get("temp_f", {}).get("mean"), tmax_min_f=(res["tmax"] or {}).get("temp_f", {}).get("min"),
               tmax_max_f=(res["tmax"] or {}).get("temp_f", {}).get("max"),
               tmin_mean_f=(res["tmin"] or {}).get("temp_f", {}).get("mean"), tmin_min_f=(res["tmin"] or {}).get("temp_f", {}).get("min"),
               tmin_max_f=(res["tmin"] or {}).get("temp_f", {}).get("max"))
    hp = out / "history.csv"
    h = pd.read_csv(hp) if hp.exists() else pd.DataFrame()
    h = pd.concat([h[h.date != row["date"]] if len(h) else h, pd.DataFrame([row])]).sort_values("date")
    h.to_csv(hp, index=False)
    print(json.dumps(res, indent=1))


if __name__ == "__main__":
    main()
