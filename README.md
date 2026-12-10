# East Fryeburg terrain-adjusted temperature map (GitHub Actions + Pages)

Interactive Leaflet map (pan/zoom, OpenStreetMap / USGS Topo / Esri satellite / OpenTopoMap basemaps) with the
terrain-adjusted Tmax / Tmin field on top, drawn as unsmoothed 10 m grid cells in the WPC temperature colour ramp (1 F steps).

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
The page downloads two compact terrain files once (`terrain_z.dat` ~7 MB, `terrain_hand.dat` ~3 MB, gzip, cached by the browser)
covering the bounding box -71.207886,43.867238,-70.751953,44.164335 (about 36.5 x 33 km) at ~10 m (3650 x 3304 cells).
`engine.js` runs the regression for each 256 px map tile as you pan and zoom, one pixel per 10 m cell, so nothing is pre-rendered
and no server work is needed. Hover / tap for a cell value; the "What-if inputs" panel changes IZG temperature, wind, sky cover and
diurnal range and re-colours instantly (warns outside the training range).

Reference overlays (toggle in the layers control): Esri place names + state lines, Census TIGERweb counties, towns (county subdivisions) and incorporated places.

Colour modes (all use the WPC ramp):
- **1 F** (default): the ramp interpolated between 5 F bin centres, one colour per 1 F.
- **5 F bins**: the literal WPC banding.
- **Stretch**: 1 F-style colouring on an exaggerated axis so small terrain differences show; the legend shows real F.
Terrain outside the training range (elevation 75-520 m, height-above-local-low <= 160 m) is dimmed because the linear model
extrapolates there; the "Dim" checkbox turns that off.

## Notes / limits
- Terrain-adjusted *estimate relative to IZG*, typical error about +/-2.5 F (Tmax) and +/-3.0 F (Tmin). Not a measurement.
- After-the-day analysis; a true forecast needs forecast IZG inputs (e.g. NWS gridded forecast) in place of observations.
- Straight-edged patches come from the square-window "height above local low" predictor the model was trained with.
- Terrain grids: `python tools/build_terrain_web.py` (needs numpy, scipy, pyproj, requests; ~15 min) re-downloads the USGS 3DEP DEM and rebuilds `docs/data/terrain_*.dat` and `terrain.json`. Edit the bbox constants at the top to move the domain.
  Training project (stations, fitting): see `fryeburg_temp_model.zip`. To retrain, replace `model.json`; if the new model uses
  terrain terms other than `dz` / `dhand`, add those grids to `tools/build_terrain_web.py` (LAYERS) or the page will report the missing term.
