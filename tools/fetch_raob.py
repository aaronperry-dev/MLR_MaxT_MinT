"""KGYX radiosonde profiles (IEM RAOB archive) for each training day: 00Z and 12Z of that UTC day."""
import json, time, requests, pandas as pd
from common import *
OUT = DATA / "raob"; OUT.mkdir(exist_ok=True)
def main():
    days = pd.to_datetime(pd.read_csv(DATA / "days.csv").date)
    for d in days:
        for hh in ("00", "12"):
            f = OUT / f"{d:%Y%m%d}{hh}.json"
            if f.exists(): continue
            for a in range(5):
                r = requests.get(f"https://mesonet.agron.iastate.edu/json/raob.py?ts={d:%Y%m%d}{hh}00&station=KGYX", timeout=60)
                if r.status_code == 200: break
                time.sleep(10 * (a + 1))
            r.raise_for_status(); f.write_text(r.text); time.sleep(0.4)
    print(len(list(OUT.glob('*.json'))), "files")
if __name__ == "__main__": main()
