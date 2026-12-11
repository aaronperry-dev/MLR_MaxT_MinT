"""Per-day sounding descriptors from KGYX 00Z/12Z profiles + a per-station-day sounding-implied temperature offset."""
import json, numpy as np, pandas as pd
from common import *
G = 9.8 / 1000.0
def load(day, hh):
    j = json.load(open(DATA / "raob" / f"{day:%Y%m%d}{hh}.json"))["profiles"][0]["profile"]
    d = pd.DataFrame(j).dropna(subset=["hght", "tmpc"]).sort_values("hght").drop_duplicates("hght")
    return d.hght.values, d.tmpc.values
def Tz(h, t, z): return np.interp(z, h, t)
def mix(h, t, z0, T0):
    """dry-adiabatic parcel from z0 at T0 -> mixing height (first height where profile is warmer than the parcel)."""
    zz = np.arange(z0, z0 + 4000, 10.0); par = T0 - G * (zz - z0); env = np.interp(zz, h, t)
    k = np.where(env >= par)[0]; k = k[k > 0]
    return (zz[k[0]] if len(k) else zz[-1]), par, zz
def afternoon(h, t, z0, T0, z):
    zm, par, zz = mix(h, t, z0, T0)
    return np.where(z <= zm, T0 - G * (z - z0), np.interp(z, h, t)) , zm
def day_feats(day, z0):
    h12, t12 = load(day, "12"); h00, t00 = load(day, "00")
    inv12 = max(0.0, np.max(t12[(h12 <= h12[0] + 1500)] - t12[0]))              # surface-based inversion strength (°C) in lowest 1.5 km
    # elevated-layer lapse: sfc -> 1500 m above sfc
    lapse = (np.interp(h12[0] + 1500, h12, t12) - t12[0]) / 1.5                  # °C/km
    inv00 = max(0.0, np.max(t00[(h00 <= h00[0] + 1500)] - t00[0]))
    return dict(day=pd.Timestamp(day, tz="UTC"), inv12=inv12, lapse12=lapse, inv00=inv00)
