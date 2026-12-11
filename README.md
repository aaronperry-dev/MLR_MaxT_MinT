# Mount Washington Valley Weather Model (GitHub Actions + Pages)
Terrain-adjusted Tmax and Tmin for the East Fryeburg / Mount Washington Valley area, ME/NH.

Interactive Leaflet map (pan/zoom, OpenStreetMap / USGS Topo / Esri satellite / OpenTopoMap basemaps) with the
terrain-adjusted Tmax / Tmin field on top, drawn as unsmoothed 10 m grid cells in the WPC temperature colour ramp.

## One-time setup
1. Push this folder to `main`.
2. **Settings > Pages > Build and deployment > Source: "GitHub Actions"**  (not "Deploy from a branch").
3. Settings > Actions > General > Workflow permissions: **Read and write**.
4. Actions tab > "Mount Washington Valley Weather Model" > Run workflow (or just push; changes under `docs/` redeploy automatically).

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

Boundaries and names (layers control): state / county lines and place names are drawn by `basemap.js` from `docs/data/basemap.json`, the same
vector approach as the RRFS+HRRR Winter Weather Blender Tool (line hierarchy with casings, collision-free halo labels, names filtered by zoom).
The data is that repo's basemap.json (Natural Earth, GeoNames, Census) cropped to this region. "Town lines" are the Census TIGERweb WMS (lines only).

Display: Tmax (left) and Tmin (right) are shown side by side (stacked on a phone). They pan, zoom and hover together: the other map shows a ring at the
same spot with its own value, and the basemap / layer choices apply to both. Both maps use ONE color scale: the WPC ramp, continuous (no banding), mapped to
absolute °F, with a single shared legend, so the same temperature is the same color on both. "Color contrast" (default ×1) stretches that scale about its
middle, equally on both, when you want to see subtle terrain effects (the legend still shows real °F). The cell value shows in a tooltip next to the cursor
(tap on a phone). "Model fit & equation" lists R² (cross-validated and in-sample), the typical error and both fitted equations. All units are imperial.
The model is trained on 24 stations from 270 to 1,900 ft. Above 1,919 ft (about 2 % of this domain) it extrapolates; there is an optional
"Fade" checkbox for that, off by default, and the cell readout flags those cells.

Roads: `tools/build_roads.py` downloads OpenStreetMap highways (interstates, US and state routes, town roads) for the domain from the Overpass API
and writes `docs/data/roads_major.json` and `roads_minor.json`. The workflow runs it once, automatically, when those files are missing (or when you run the
workflow with "rebuild_roads" ticked), then commits them. The page draws them with casings by class, simplified MUTCD-style route shields
(Interstate, US, state) and road names set along the road. If the files are not there yet the page just has no road layer.

## Notes / limits
- Terrain-adjusted *estimate relative to IZG*, typical error about +/-2.7 F (Tmax) and +/-3.5 F (Tmin) at 80-580 m (leave-one-station-out). Not a measurement.
- Independent check above the training range (stations not used in the fit): Tmax at Carter Notch (1002 m) bias -0.1 C / RMSE 2.4 C; Mount Washington (1910 m) bias +0.4 C.
  Tmin runs too warm at elevation: bias about -1.5 to -2.6 C at 800-1000 m and -7.6 C at 1910 m. Treat summit Tmin as an upper bound.
- After-the-day analysis; a true forecast needs forecast IZG inputs (e.g. NWS gridded forecast) in place of observations.
- Straight-edged patches come from the square-window "height above local low" predictor the model was trained with.
- Terrain grids: `python tools/build_terrain_web.py` (needs numpy, scipy, pyproj, requests; ~15 min) re-downloads the USGS 3DEP DEM and rebuilds `docs/data/terrain_*.dat` and `terrain.json`. Edit the bbox constants at the top to move the domain.
  Training project (stations, fitting): see `fryeburg_temp_model.zip`. To retrain, replace `model.json`; if the new model uses
  terrain terms other than `dz` / `dhand`, add those grids to `tools/build_terrain_web.py` (LAYERS) or the page will report the missing term.

## High-elevation Tmin and the Gray (GYX) radiosonde
`predict_live.py` also reads the 12Z KGYX sounding of the analysis day from the IEM RAOB archive and writes a free-air temperature-offset table (vs the IZG ground level, every 50 m) into `latest.json`.
In the page, Tmin above 1,919 ft (the top of the training stations) is blended from 0 % to 100 % sounding between 1,919 ft and 3,280 ft; Tmax uses the regression alone.
Why: with 48 sounding-days, soundings did not improve the valley/low-hill fit (Tmax RMSE 1.49 -> 1.45 °C, Tmin unchanged, nested leave-one-station-out), but at Mount Washington the Tmin bias fell from +7.7 to +0.2 °C
(RMSE 9.3 -> 4.8 °C). If the sounding cannot be fetched the page silently falls back to the regression.
Defaults: USGS Topo basemap, color contrast x1 (the legend spans the full standard WPC scale, -45 to 105 F; raise the contrast slider to exaggerate small differences).

## Sounding MaxT forecast (optional)
A second scheduled run (14:25 UTC, after the 12Z Gray sounding) computes the SPC/SHARPpy-style MaxT from the radiosonde, calibrates it to the airport window Tmax
(MaxT is ~8 °F low in winter; calibration includes a seasonal term; leave-one-day-out error 5.3 °F) and stores it in `latest.json`.
The panel's "Show this forecast on the Tmax map" button feeds that value, with median wind/sky, into the Tmax model.
Expected site error is about 5.7 °F, versus 2.7 °F for the analysis with the airport observation; adding MaxT to the analysis gains only about 1 %.
Test scripts: `tools/raob_test.py`, `tools/blend_test.py`.

## Route markers and legend
Maine state routes are drawn as the plain black-on-white marker used in Maine (the Commons "Maine x.svg" style, which the Wikipedia highway-system article describes as black-on-white, nearly identical to Massachusetts):
a rounded square for 1–2 digit routes and a wider rectangle for 3 digits (MaineDOT sizes 24×24 in and 30×24 in). New Hampshire routes use a rounded plate, US routes a white shield, Interstates the blue/red shield.
The legend shows the whole WPC color ramp (−45 to 105 on the color scale), not just the predicted range; the boxed section marks the range actually present on the maps. With "Color contrast" above ×1 the tick labels are the real °F that each color stands for.

## Contours, peaks and speed
* **Terrain contours** (layer toggle, on by default) are generated in the browser from the 10 m DEM by marching squares on a lightly smoothed grid, so they are sharp at every zoom. Standard USGS-style hierarchy:
  zoom < 12: 200 ft lines only; zoom 12-14: 40 ft minor + 200 ft index lines; zoom 15+: 20 ft minor + 100 ft index lines. Index lines are labelled with their elevation in feet.
* **Peaks and mountain names** (layer toggle): `tools/build_peaks.py` reads every named OpenStreetMap `natural=peak` in the domain (the workflow runs it once, like the road build; tick "rebuild_roads" to refresh).
  The browser then takes each peak's elevation (the OSM `ele` tag if present, otherwise the DEM) and its local relief from the DEM, and shows it by zoom: >= 820 ft of relief from zoom 9, >= 490 ft from 11, >= 260 ft from 13, everything else from 15.
  Labels never overlap place names, shields or each other.
* **Speed:** the Tmax and Tmin maps share one overlay drawing (painted once and copied), the vector overlays repaint only when a pan or zoom ends, the twin map no longer repaints while it follows, hover updates are limited to one per frame and suspended while dragging, and the overlay bitmaps are smaller and reused.

## Which day is analysed
From 08:00 local standard time the runs analyse **today**: the Tmin window (08-12Z) is over, so Tmin is observed, while Tmax (window 16-22Z) is the **forecast** from the Gray 12Z sounding (calibrated MaxT, typical error about 5.9 F) until the window has finished at 23Z (the 23:35 UTC run uses observed Tmax). Before 08:00 the last completed day is shown. If today's sounding is missing the page falls back to the last completed day. The page header and the Tmax map title say which is shown.
Contours are off by default (toggle them in the layers box); the tooltip shows temperature and elevation only.

## Roads (Esri) and the high-elevation Tmin profile
* **Roads, shields and names** now default to Esri's standard "World Transportation" reference layer (Esri's own road colors, route shields and names). The OpenStreetMap vector roads with their own style are still available as an optional layer (off by default).
* **High-elevation Tmin.** Above 1,919 ft the Tmin profile follows the shape of the Gray 12Z sounding but is pinned at both ends to real data: to the regression at 1,919 ft and to the observed Mount Washington Tmin of the same 08-12Z window at 6,270 ft
  (`predict_live.py` reads MWN from IEM). A first version that applied the sounding as an offset from the airport put Kearsarge North colder than Mount Washington on a strong-inversion night (airport 17 F, MWN 19 F, summit estimate 13 F).
  Pinning to MWN keeps the profile continuous and, on the 47 station-days at 800-1000 m used as a check, lowered the Tmin RMSE from 4.6 to 4.1 C (no fitting to those stations). The blend is 0 % at 1,919 ft and 100 % at 3,280 ft; without MWN data it falls back to the earlier offset method.
