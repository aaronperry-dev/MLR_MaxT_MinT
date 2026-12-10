# East Fryeburg terrain-adjusted temperature map (GitHub Actions + Pages)

Interactive Leaflet map (pan/zoom, OpenStreetMap / USGS Topo / Esri satellite / OpenTopoMap basemaps) with the
terrain-adjusted Tmax / Tmin field on top, drawn as unsmoothed 10 m grid cells in the WPC temperature colour ramp.

## One-time setup
1. Push this folder to `main`.
2. **Settings > Pages > Build and deployment > Source: "GitHub Actions"**  (not "Deploy from a branch").
3. Settings > Actions > General > Workflow permissions: **Read and write**.
4. Actions tab > "East Fryeburg temperature map" > Run workflow (or just push; changes under `docs/` redeploy automatically).

Site URL: `https://<user>.github.io/<repo>/`  (e.g. https://aaronperry-dev.github.io/MLR_MaxT_MinT/)

## What runs
`build` job (daily 09:17 UTC, on manual run, and on push): `predict_live.py` pulls Fryeburg airport (IZG) observations from the
Iowa Environmental Mesonet for the previous completed local day, writes `docs/data/latest.json` (inputs + fitted coefficients) and
appends `docs/data/history.csv`, commits them, and uploads `docs/` as the Pages artifact.
`deploy` job: publishes that artifact with `actions/deploy-pages`.

## In the browser
`engine.js` evaluates the regression per cell from `docs/data/terrain.bin` (10 m-resolution dz and height-above-local-low grids,
resampled to lat/lon, 640 x 640 cells over ~6 km) and `latest.json`. Hover / tap for a cell value; the "What-if inputs" panel
lets you change IZG temperature, wind, sky cover and diurnal range and re-colours instantly (warns outside the training range).
"Smooth" interpolates the WPC colours between bin centres; "5 °F bins" is the literal WPC banding (terrain differences are
usually smaller than one 5 °F bin, so that view is often a single colour).

## Notes / limits
- Terrain-adjusted *estimate relative to IZG*, typical error about +/-2.5 F (Tmax) and +/-3.0 F (Tmin). Not a measurement.
- After-the-day analysis; a true forecast needs forecast IZG inputs (e.g. NWS gridded forecast) in place of observations.
- Straight-edged patches come from the square-window "height above local low" predictor the model was trained with.
- Terrain grids: `tools/build_terrain_web.py` (needs numpy, scipy, pyproj) rebuilds `docs/data/terrain.*` from `static/study_features.npz`.
  Training project (stations, fitting): see `fryeburg_temp_model.zip`. To retrain, replace `model.json`; if the new model uses
  terrain terms other than `dz` / `dhand`, add those grids to `tools/build_terrain_web.py` (LAYERS) or the page will report the missing term.
