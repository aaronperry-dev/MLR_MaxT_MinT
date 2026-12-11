import numpy as np, pandas as pd, fit_model as F
from raob_feats import *
obs = F.build(); ter = pd.read_csv(DATA/"station_terrain.csv").set_index("station"); z0 = ter.loc["REF","z_dem"]
days = sorted(obs.day.dt.tz_convert("UTC").dt.tz_localize(None).unique()) if obs.day.dt.tz is not None else sorted(obs.day.unique())
dfe = pd.DataFrame([day_feats(pd.Timestamp(d), z0) for d in days]); dfe["day"] = pd.to_datetime(dfe.day).dt.tz_localize(None)
obs["day"] = pd.to_datetime(obs.day).dt.tz_localize(None) if obs.day.dt.tz is not None else obs.day
obs = obs.merge(dfe, on="day", how="left")
obs["z"] = ter.loc[obs.station, "z_dem"].values
def snd_offsets(r):
    d = pd.Timestamp(r.day); h12,t12 = load(d,"12"); h00,t00 = load(d,"00")
    out = {}
    out["sn12"] = Tz(h12,t12,r.z) - Tz(h12,t12,z0)                                  # free-air difference at 12Z (Tmin)
    out["sn00"] = Tz(h00,t00,r.z) - Tz(h00,t00,z0)
    out["snm"] = 0.5*(out["sn12"]+out["sn00"])
    if not np.isnan(r.ref_tmax):
        Ta, zm = afternoon(h12,t12,z0,r.ref_tmax,np.array([r.z, z0]))
        out["sx"] = Ta[0]-Ta[1]; out["zmix"] = (zm - z0)/1000.0
    else: out["sx"]=np.nan; out["zmix"]=np.nan
    return out
S = pd.DataFrame([snd_offsets(r) for r in obs.itertuples()]); obs = pd.concat([obs.reset_index(drop=True), S], axis=1)
res = {}
for tgt in ("tmax","tmin"):
    df = F.add_regime(obs.dropna(subset=[tgt,"n_wind","x_wind"]).copy().reset_index(drop=True), tgt)
    df["dT"] = df[tgt]-df[f"ref_{tgt}"]
    bad = np.abs(df.dT-df.groupby("station").dT.transform("median"))>F.OUTLIER_C; df = df[~bad].reset_index(drop=True); y=df.dT.values
    # new candidate terms
    df["inv"] = df.inv12/5.0; df["inv0"] = df.inv00/5.0; df["lap"] = df.lapse12/5.0
    for t in F.TERR[tgt]:
        df[f"{t}:inv"] = df[t]*df.inv; df[f"{t}:inv0"] = df[t]*df.inv0; df[f"{t}:lap"] = df[t]*df.lap
    df["zm"] = df.zmix; df["dz:zm"] = df.dz*df.zm
    base = F.cands(tgt)
    sets = {"current (IZG obs only)": base,
            "+ inversion/lapse (12Z, 00Z)": base + ["inv","inv0","lap"] + [f"{t}:{s}" for t in F.TERR[tgt] for s in ("inv","inv0","lap")],
            "+ sounding free-air offset": base + ["sn12","sn00","snm"] + (["sx","zm","dz:zm"] if tgt=="tmax" else []),
            "+ all sounding terms": base + ["inv","inv0","lap","sn12","sn00","snm"] + [f"{t}:{s}" for t in F.TERR[tgt] for s in ("inv","inv0","lap")] + (["sx","zm","dz:zm"] if tgt=="tmax" else [])}
    print(f"\n=== {tgt.upper()} n={len(df)}  const-offset RMSE {F.loso_rmse(df,y,[]):.3f}  IZG-only RMSE {np.sqrt(np.mean(y**2)):.3f} °C")
    for name,c in sets.items():
        m,cv = F.forward(df,y,c); pn = F.nested(df,y,c)
        print(f"  {name:32s} terms={m}\n     selection-CV RMSE {cv:.3f} | nested RMSE {np.sqrt(np.mean((y-pn)**2)):.3f} °C | offset R2 {F.r2(y,pn):.3f} | abs R2 {F.r2(df[tgt].values, df[f'ref_{tgt}'].values+pn):.4f}")
