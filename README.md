# East Fryeburg terrain-adjusted temperature maps (GitHub Actions + Pages)

Every morning (09:17 UTC) the workflow analyses the **previous completed local day**:

1. Pulls Fryeburg airport (IZG) observations from the Iowa Environmental Mesonet.
2. Computes the same inputs used in training: IZG Tmax (16-22Z window) / Tmin (08-12Z window), mean wind and
   clear-sky fraction in the regime windows, and the day's diurnal range.
3. Applies the fitted regression (`model.json`) to the precomputed 10 m USGS 3DEP terrain grids
   (`static/study_features.npz`, 600 x 600 cells = 6 km x 6 km around 44.01 N, 70.93 W).
4. Writes `docs/tmax.jpg`, `docs/tmin.jpg`, `docs/latest.json`, `docs/history.csv` and commits them.

## Setup
1. Create a GitHub repo and push this folder to `main`.
2. Settings > Pages > Deploy from branch > `main` / `/docs`.
3. Actions tab > "East Fryeburg temperature maps" > Run workflow (optionally enter a date, e.g. 2026-12-08).
   After that it runs daily. (Settings > Actions > General: allow read & write permissions for the workflow token.)

## Notes / limits
- Output is a terrain-adjusted *estimate relative to IZG*, with typical error about +/-2.5 F (Tmax) and +/-3.0 F (Tmin).
- It is an after-the-day analysis. Tmin uses the whole day's diurnal range, so a true forecast would need forecast
  inputs (e.g. NWS gridded forecast for IZG) in place of observed ones.
- Straight-edged patches in the maps come from the square-window "height above local low" predictor, which the model was trained with.
- Training project (stations, MADIS download, fitting): see `fryeburg_temp_model.zip`. To retrain, replace `model.json`.
- Keep the regime inputs inside the training range (night wind <= ~7 kt, day wind <= ~10 kt, IZG diurnal range 5-25 C).
