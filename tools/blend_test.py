import json, numpy as np, pandas as pd
from raob_feats import *
M=json.load(open(DATA/"model.json")); V=pd.read_csv(DATA/"validate_high.csv",parse_dates=["day"])
ter=pd.read_csv(DATA/"station_terrain.csv").set_index("station"); z0=ter.loc["REF","z_dem"]
def pred(df,co):
    p=np.full(len(df),co["intercept"])
    for k,v in co.items():
        if k=="intercept": continue
        t=np.ones(len(df))
        for f in k.split(":"): t=t*df[f].values
        p+=v*t
    return p
# add MWN rows from the training table (window Tmin, same offset definition as the fit)
m=pd.read_csv(DATA/"fit_tmin_withMWN.csv",parse_dates=["day"]); m=m[m.station=="MWN"].copy(); m["tgt"]="tmin"; m["obs_off"]=m.tmin-m.ref_tmin; m["elev"]=ter.loc["MWN","z_dem"]
m["wnd"]=m.n_wind/5; m["clr"]=m.n_clear
W=pd.concat([V[V.tgt=="tmin"],m[["station","elev","tgt","day","dz","dhand","obs_off","dtr","wnd","clr","doy","s1","c1"]]],ignore_index=True)
W["day"]=pd.to_datetime(W.day).dt.tz_localize(None) if pd.to_datetime(W.day).dt.tz is not None else pd.to_datetime(W.day)
W["reg"]=pred(W,M["tmin"]["coef"])
def sn(r,hh="12"):
    h,t=load(r.day,hh); return Tz(h,t,r.elev)-Tz(h,t,z0)
W["s12"]=[sn(r) for r in W.itertuples()]; W["s00"]=[sn(r,"00") for r in W.itertuples()]; W["sm"]=(W.s12+W.s00)/2
def ramp(z,a,b): return np.clip((z-a)/(b-a),0,1)
print("TMIN, elevated stations (bias, RMSE in °C; offsets vs IZG)")
rows=[]
for s,g in W.groupby("station"):
    z=g.elev.values; r={"station":s,"elev":round(z[0]),"n":len(g),"regression":None}
    def rep(p): e=g.obs_off.values-p; return f"{-e.mean():+.2f}/{np.sqrt((e**2).mean()):.2f}"
    r["regression"]=rep(g.reg.values); r["sounding12Z"]=rep(g.s12.values); r["sounding avg00+12"]=rep(g.sm.values)
    for a,b in ((585,800),(585,1000),(700,1000)):
        w=ramp(z,a,b); r[f"blend {a}-{b} (12Z)"]=rep((1-w)*g.reg.values+w*g.s12.values)
    rows.append(r)
print(pd.DataFrame(rows).to_string(index=False))
