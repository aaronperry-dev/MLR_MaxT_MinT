import numpy as np, pandas as pd, fit_model as F
from common import *
M=pd.read_csv(DATA/"maxt_vs_izg.csv",parse_dates=["day"])
# 1) calibrated MaxT as a forecast of the IZG window max (leave-one-day-out)
x=M.maxt_f.values; y=M.win_f.values; doy=M.day.dt.dayofyear.values
def loo(X):
    p=np.empty(len(y))
    for i in range(len(y)):
        m=np.arange(len(y))!=i; b,*_=np.linalg.lstsq(X[m],y[m],rcond=None); p[i]=X[i]@b
    return p
one=np.ones(len(y)); 
for name,X in {"MaxT only (slope+intercept)":np.column_stack([one,x]),"MaxT + season (sin/cos)":np.column_stack([one,x,np.sin(2*np.pi*doy/365.25),np.cos(2*np.pi*doy/365.25)])}.items():
    p=loo(X); print(f"{name:30s} IZG window-Tmax forecast RMSE {np.sqrt(np.mean((y-p)**2)):.1f} °F (climatology sd {y.std():.1f}, raw MaxT RMSE {np.sqrt(np.mean((y-x)**2)):.1f})")
# 2) full chain: site Tmax from sounding-only reference + terrain model, vs IZG-obs reference
obs=F.build(); obs["day"]=pd.to_datetime(obs.day).dt.tz_localize(None) if obs.day.dt.tz is not None else obs.day
df=F.add_regime(obs.dropna(subset=["tmax","n_wind","x_wind"]).copy().reset_index(drop=True),"tmax"); df=df[~df.station.isin(["MWN"])].reset_index(drop=True)
df=df.merge(M[["day","maxt_f"]],on="day",how="left"); df["dT"]=df.tmax-df.ref_tmax; y2=df.dT.values
terms=['dz','wnd','dz:wnd','clr','dz:clr','dtr','dz:dtr','s1']; pn=F.predict_loso(df,y2,terms)
abs_obs=df.ref_tmax.values+pn; print(f"\nsite Tmax RMSE, IZG-observed reference + terrain model: {np.sqrt(np.mean((df.tmax-abs_obs)**2))*1.8:.2f} °F")
# calibrated MaxT reference (LOO by day) -> same terrain offset
dayidx={d:i for i,d in enumerate(M.day)}; pm=loo(np.column_stack([one,x,np.sin(2*np.pi*doy/365.25),np.cos(2*np.pi*doy/365.25)]))
refc=(pm[[dayidx[d] for d in df.day]]-32)/1.8
abs_snd=refc+pn; print(f"site Tmax RMSE, calibrated sounding MaxT reference + terrain model (no IZG obs): {np.sqrt(np.mean((df.tmax-abs_snd)**2))*1.8:.2f} °F")
# 3) analysis mode: does MaxT help once IZG obs are known?
df["mx"]=((df.maxt_f-8.0)-(df.ref_tmax*1.8+32))/18; df["dz:mx"]=df.dz*df.mx
for name,t in {"current":terms,"+ mx":terms+["mx"],"+ mx, dz:mx":terms+["mx","dz:mx"]}.items():
    print(f"  analysis mode {name:12s} LOSO RMSE {F.loso_rmse(df,y2,t)*1.8:.3f} °F")
