#!/usr/bin/env python3
"""Daily inputs for the Mount Washington Valley Weather Model (terrain-adjusted Tmax and Tmin).

Pulls Fryeburg airport (IZG) observations from the Iowa Environmental Mesonet and computes the same window extremes /
regime inputs the regression was trained on. Writes docs/data/latest.json (inputs + fitted coefficients) and appends
docs/data/history.csv. The map in docs/ evaluates the model per tile in the browser, so no grids are built here.

    python predict_live.py                  # previous completed local (EST) day
    python predict_live.py --date 2026-12-08
"""
import argparse, datetime as dt, io, json, time
from pathlib import Path

import pandas as pd
import requests

ROOT = Path(__file__).resolve().parent
IEM = "https://mesonet.agron.iastate.edu"
STATION, NET = "IZG", "ME_ASOS"
TMIN_HOURS, TMAX_HOURS = range(8, 13), range(16, 23)      # UTC windows used in training
REG_HOURS = {"tmin": (0, 12), "tmax": (15, 22)}           # UTC hours averaged for wind / sky regime
MIN_HRS = {"tmax": 5, "tmin": 3}                          # distinct hours with obs required in window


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
    nxt = fetch_obs(day + dt.timedelta(days=1))           # LST day = 05Z(day) .. 05Z(day+1)
    both = pd.concat([o, nxt])
    t0 = pd.Timestamp(day, tz="UTC") + pd.Timedelta(hours=5)
    lst = both[(both.time >= t0) & (both.time < t0 + pd.Timedelta(hours=24))].dropna(subset=["tmpf"])
    return (lst.tmpf.max() - lst.tmpf.min()) / 1.8, "metar_fallback"


SND_A, SND_B, SND_Z0, SND_STEP, SND_TOP = 585.0, 1000.0, 133.69, 50.0, 2100.0     # blend ramp (m), IZG ground (m), table step and top (m)


def fetch_sounding(day):
    """KGYX 12Z radiosonde of the UTC day (IEM archive) -> free-air temperature offset vs the IZG ground level, every 50 m.
    Used only for Tmin above the training stations. Returns None if unavailable (the page then uses the regression alone)."""
    import numpy as np
    try:
        r = get("https://mesonet.agron.iastate.edu/json/raob.py", params=dict(ts=day.strftime("%Y%m%d") + "1200", station="KGYX"))
        prof = pd.DataFrame(r.json()["profiles"][0]["profile"]).dropna(subset=["hght", "tmpc"]).sort_values("hght").drop_duplicates("hght")
        if len(prof) < 15 or prof.hght.max() < 3000:
            return None
        zz = np.arange(0.0, SND_TOP + 1, SND_STEP)
        t = np.interp(zz, prof.hght.values, prof.tmpc.values)
        t0 = float(np.interp(SND_Z0, prof.hght.values, prof.tmpc.values))
        return dict(station="KGYX", valid=day.strftime("%Y-%m-%d") + " 12Z", z0=0.0, step=SND_STEP, tc=[round(float(x), 2) for x in t], t0=round(t0, 2),
                    off=[round(float(x - t0), 2) for x in t], a=SND_A, b=SND_B)
    except Exception as e:                                  # network / missing sounding: not fatal
        print("sounding unavailable:", e)
        return None


MAXT_CAL = (22.7977, 0.6864, -2.4786, -10.3861)     # IZG window Tmax (F) = c0 + c1*MaxT_F + c2*sin + c3*cos (fit on the 48 training days; leave-one-day-out RMSE 5.3 F)
FC_WIND_KT, FC_CLEAR = 4.5, 0.75                    # training medians, used for the regime terms of a sounding-only forecast


def sounding_maxt_f(prof):
    """SPC/SHARPpy 'MaxT': mean potential temperature of the lowest 100 hPa brought dry-adiabatically to the surface, +2 F."""
    import numpy as np
    p = prof.sort_values("pres", ascending=False).drop_duplicates("pres"); ps = float(p.pres.iloc[0]); pp = np.arange(ps, ps - 100.01, -2.0)
    t = np.interp(pp[::-1], p.pres.values[::-1], p.tmpc.values[::-1])[::-1] + 273.15
    return float((t * (1000 / pp) ** 0.2857).mean() * (ps / 1000) ** 0.2857 - 273.15) * 1.8 + 32 + 2


def fetch_forecast(fday):
    """Sounding-only Tmax reference for UTC day `fday`: calibrated MaxT from that day's 12Z KGYX radiosonde. None if not yet launched."""
    import numpy as np
    try:
        r = get("https://mesonet.agron.iastate.edu/json/raob.py", params=dict(ts=fday.strftime("%Y%m%d") + "1200", station="KGYX"))
        pr = r.json()["profiles"]
        if not pr:
            return None
        prof = pd.DataFrame(pr[0]["profile"]).dropna(subset=["pres", "tmpc"])
        if len(prof) < 15:
            return None
        mx = sounding_maxt_f(prof); doy = fday.timetuple().tm_yday
        c = MAXT_CAL; f = c[0] + c[1] * mx + c[2] * np.sin(2 * np.pi * doy / 365.25) + c[3] * np.cos(2 * np.pi * doy / 365.25)
        return dict(date=fday.isoformat(), valid=fday.strftime("%Y-%m-%d") + " 12Z", maxt_f=round(mx, 1), izg_tmax_f=round(float(f), 1), rmse_f=5.3, wind_kt=FC_WIND_KT, clear_frac=FC_CLEAR)
    except Exception as e:
        print("forecast unavailable:", e)
        return None


ANCHOR = dict(station="MWN", z_m=1911.8)


def fetch_anchor(day):
    """Mount Washington (MWN, 1,912 m) observed Tmin for the same 08-12Z window: a real measurement high above the valley inversion."""
    try:
        d2 = day + dt.timedelta(days=1)
        q = (f"station=MWN&data=tmpf&year1={day.year}&month1={day.month}&day1={day.day}&year2={d2.year}&month2={d2.month}&day2={d2.day}"
             "&tz=Etc/UTC&format=onlycomma&latlon=no&missing=M&trace=T&direct=no&report_type=3&report_type=4")
        o = pd.read_csv(io.StringIO(get(f"{IEM}/cgi-bin/request/asos.py?{q}").text))
        o["time"] = pd.to_datetime(o.valid, utc=True); o["tmpf"] = pd.to_numeric(o.tmpf, errors="coerce"); o = o[o.time.dt.date == day].dropna(subset=["tmpf"])
        w = o[o.time.dt.hour.isin(list(TMIN_HOURS))]
        if w.time.dt.hour.nunique() < 3:
            return None
        return dict(ANCHOR, tmin_c=round((w.tmpf.min() - 32) / 1.8, 2), valid=day.isoformat() + " 08-12Z")
    except Exception as e:
        print("MWN anchor unavailable:", e)
        return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--date", help="local (EST) day to analyse, YYYY-MM-DD; default = today from 08:00 LST (Tmax forecast until 23Z), else the previous day")
    ap.add_argument("--forecast-date", help="UTC day whose 12Z sounding drives the Tmax forecast (default: today, only after 13Z)")
    ap.add_argument("--outdir", default=str(ROOT / "docs"))
    a = ap.parse_args()
    out = Path(a.outdir) / "data"
    out.mkdir(parents=True, exist_ok=True)
    now = dt.datetime.now(dt.timezone.utc)
    now_lst = now - dt.timedelta(hours=5)                                              # local standard time
    today = now_lst.date()
    # The Tmin window (08-12Z) is over by 08:00 LST, so from then on TODAY is analysed: Tmin from observations and, until the Tmax window (16-22Z)
    # has finished (23Z), Tmax from the Gray 12Z sounding forecast. Earlier than 08:00 LST the last completed day is used.
    day = (dt.datetime.strptime(a.date, "%Y-%m-%d").date() if a.date
           else (today if now_lst.hour >= 8 else today - dt.timedelta(days=1)))
    pending = (day == today and now.hour < 23)                                         # today's Tmax not observed yet
    fday = dt.datetime.strptime(a.forecast_date, "%Y-%m-%d").date() if a.forecast_date else (day if pending else (now.date() if now.hour >= 13 else None))
    fc = fetch_forecast(fday) if fday else None
    if pending and fc is None:                                                         # no sounding yet: fall back to the last completed day
        day, pending = today - dt.timedelta(days=1), False
        fday = now.date() if now.hour >= 13 else None
        fc = fetch_forecast(fday) if fday else None

    model = json.load(open(ROOT / "model.json"))
    o = fetch_obs(day)
    dtr_c, dtr_src = local_day_dtr_c(o, day)
    res = dict(date=day.isoformat(), partial_day=(day == today), generated_utc=now.strftime("%Y-%m-%d %H:%MZ"),
               doy=day.timetuple().tm_yday, izg={}, inputs={"dtr_c": round(dtr_c, 2), "dtr_source": dtr_src},
               tmax=None, tmin=None,
               model={t: model[t] for t in ("tmax", "tmin")},
               training_range=dict(wind_kt=dict(tmax=[0.6, 10.5], tmin=[0.0, 7.6]), dtr_c=[5.0, 25.0]))
    for tgt, hours, fn in (("tmax", TMAX_HOURS, "max"), ("tmin", TMIN_HOURS, "min")):
        if tgt == "tmax" and pending:                                                  # forecast Tmax: airport value from the sounding, typical regime
            res["inputs"]["tmax"] = dict(wind_kt=fc["wind_kt"], clear_frac=fc["clear_frac"])
            res["tmax"] = dict(status="forecast", typical_error_f=round(((model["tmax"]["rmse_c"] * 1.8) ** 2 + fc["rmse_f"] ** 2) ** 0.5, 1))
            continue
        t_ref = window_extreme(o, hours, fn, MIN_HRS[tgt])
        wind, clr = regime(o, tgt)
        res["inputs"][tgt] = dict(wind_kt=round(wind, 1) if wind == wind else None,
                                  clear_frac=round(clr, 2) if clr == clr else None)
        if t_ref is None or wind != wind or clr != clr:
            res[tgt] = dict(status="insufficient_obs")
            continue
        res["izg"][tgt + "_c"] = round(t_ref, 2)
        res["izg"][tgt + "_f"] = round(t_ref * 1.8 + 32, 1)
        res[tgt] = dict(status="ok", typical_error_f=round(model[tgt]["rmse_c"] * 1.8, 1))
    if pending and "tmin_c" in res["izg"]:                                             # the day is not over: expected range = forecast Tmax - observed Tmin
        exp = (fc["izg_tmax_f"] - 32) / 1.8 - res["izg"]["tmin_c"]
        if exp > dtr_c:
            res["inputs"]["dtr_c"], res["inputs"]["dtr_source"] = round(exp, 2), "forecast"
    if fc:
        res["forecast"] = fc
    snd = fetch_sounding(day)
    if snd:
        res["sounding"] = snd
        anc = fetch_anchor(day)
        if anc:
            res["anchor"] = anc
    res["notes"] = ["Terrain-adjusted estimate relative to IZG, not a measurement.",
                    "Windows are UTC-hour window extremes, not calendar-day extremes.",
                    "Trained on 24 MADIS stations (82-580 m), 48 days (Dec 2025 - Nov 2026), leave-one-station-out validated; checked independently at 800-1910 m.",
                    "Tmin above 1,919 ft is blended (fully by 3,280 ft) into a profile that follows the Gray (GYX) 12Z sounding and is pinned to the regression at 1,919 ft and to the observed Mount Washington Tmin at 6,270 ft; Tmax uses the regression alone."]
    json.dump(res, open(out / "latest.json", "w"), indent=1)

    row = dict(date=res["date"], izg_tmax_c=res["izg"].get("tmax_c"), izg_tmin_c=res["izg"].get("tmin_c"),
               izg_wind_night_kt=res["inputs"]["tmin"]["wind_kt"], izg_clear_night=res["inputs"]["tmin"]["clear_frac"],
               izg_wind_day_kt=res["inputs"]["tmax"]["wind_kt"], izg_clear_day=res["inputs"]["tmax"]["clear_frac"],
               izg_dtr_c=res["inputs"]["dtr_c"])
    hp = out / "history.csv"
    h = pd.read_csv(hp) if hp.exists() else pd.DataFrame()
    h = pd.concat([h[h.date != row["date"]] if len(h) else h, pd.DataFrame([row])]).sort_values("date")
    h.to_csv(hp, index=False)
    print(json.dumps(res, indent=1))


if __name__ == "__main__":
    main()
