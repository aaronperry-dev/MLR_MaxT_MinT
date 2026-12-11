import json, numpy as np, pandas as pd
from common import *
def prof(day,hh="12"):
    d=pd.DataFrame(json.load(open(DATA/"raob"/f"{day:%Y%m%d}{hh}.json"))["profiles"][0]["profile"]).dropna(subset=["pres","tmpc","hght"]).sort_values("pres",ascending=False).drop_duplicates("pres")
    return d
def maxt_sharp(d):
    """SPC/SHARPpy 'MaxT': mean theta of the lowest 100 hPa brought dry-adiabatically to the surface, +2 F."""
    ps=d.pres.values[0]; pp=np.arange(ps,ps-100.01,-2.0)
    T=np.interp(pp[::-1],d.pres.values[::-1],d.tmpc.values[::-1])[::-1]+273.15
    th=T*(1000/pp)**0.2857; mt=th.mean(); return (mt*(ps/1000)**0.2857-273.15)*1.8+32+2
days=pd.to_datetime(pd.read_csv(DATA/"days.csv").date); dd=pd.read_csv(DATA/"days.csv",parse_dates=["date"])
rows=[]
for d,mx in zip(dd.date,dd.max_tmpf):
    p=prof(d); rows.append(dict(day=d,maxt_f=maxt_sharp(p),izg_max_f=mx))
R=pd.DataFrame(rows); e=R.maxt_f-R.izg_max_f
print("SPC-style MaxT vs IZG observed daily max (°F), n=%d: bias %+.1f, RMSE %.1f, corr %.2f"%(len(R),e.mean(),np.sqrt((e**2).mean()),np.corrcoef(R.maxt_f,R.izg_max_f)[0,1]))
# vs window max (16-22Z) used by the model
f=pd.read_csv(DATA/"fit_tmax.csv",parse_dates=["day"]); w=f.groupby("day").ref_tmax.first().reset_index(); w["day"]=pd.to_datetime(w.day).dt.tz_localize(None)
R["day"]=pd.to_datetime(R.day); M=R.merge(w,on="day"); M["win_f"]=M.ref_tmax*1.8+32; e2=M.maxt_f-M.win_f
print("vs window (16-22Z) max: bias %+.1f RMSE %.1f corr %.2f n=%d"%(e2.mean(),np.sqrt((e2**2).mean()),np.corrcoef(M.maxt_f,M.win_f)[0,1],len(M)))
print("persistence ref (IZG 12Z-morning temp->?) skipped; climatological sd of window max: %.1f °F"%M.win_f.std())
M.to_csv(DATA/"maxt_vs_izg.csv",index=False)
