# WisNuSite interface

Static HTML/CSS/JavaScript served by Nginx, which proxies `/api/` to the FastAPI
backend. Start the stack with `docker compose up -d --build --wait db api frontend`
and open http://localhost:8080. Opening `index.html` directly does not connect to the
API. `FRONTEND_PORT` overrides the host port. The interface language is English.
See the [backend guide](../docs/BACKEND.md) for the API and calculation rules.
The interface has no user authentication. Research data, attribute access, exports and printed
reports require separate source-permission review before public hosting; see
[Dataset rights](../docs/DATA_RIGHTS.md). Hiding a layer or run is not an access-control mechanism.

## Code structure

Plain scripts, no build step; `index.html` loads them in this order. Each file in `app/` except
`core.js` and `main.js` defines one object that keeps its own state and exposes only what other
parts call. The shared state (`state`, `catalog`, `scenario`, `result`, Undo history) and
`render()`, `mutate()` and `instance()` stay global in `core.js`, so every module, the assistant
panel and the browser checks see the same workspace.

| File | Object | Responsibility |
| --- | --- | --- |
| `icons.js`, `boundaries.js`, `print.js`, `activity.js`, `assistant.js` | `uiIcon`, `BoundaryMap`, `MapPrint`, `Activity`, `AssistantPanel` | Icons, SVG map, print preview, task progress, chat panel |
| `app/core.js` | (globals) | API helper, shared state, layer predicates, scenario spec, `render()` |
| `app/workspace.js` | `Workspace` | Server workspace draft sync for the assistant |
| `app/scope.js` | `Scope` | Analysis area: label, outline, dialog |
| `app/layers.js` | `LayerList` | Layer rows, mode chips, next-run summary, layer menu, settings, guidance |
| `app/map-view.js` | `MapView` | Map images and result legend, cell popup, side panels, place search |
| `app/attributes.js` | `AttributeTable` | Attribute drawer |
| `app/catalog.js` | `CatalogDialog` | Catalog dialog, prepared-layer deletion |
| `app/tools.js` | `Tools` | Threshold, Buffer, Rasterize, Polygon to point; prefilled for Prepare again |
| `app/rebuild.js` | `Rebuild` | Prepare again: repeat a recorded step and the steps after it |
| `app/overlay.js` | `Overlay` | Run checklist, automatic preparation, overlay job |
| `app/scenarios.js` | `Scenarios` | Draft, save, open, copy, delete, Undo/Redo, settings files |
| `app/history.js` | `RunHistory` | Run history, hidden runs, comparison |
| `app/layer-info.js` | `LayerInfo` | Information card, layer notes, Prepare again buttons |
| `app/print-controls.js` | `PrintControls` | Print button for the map and the comparison |
| `app/main.js` | | Connects the assistant panel and starts the application |

A new feature goes in its own file and object: add the file to `index.html` and to `check:syntax`
in `package.json`. The Docker image copies the whole `app/` folder.

Layer warning buttons open guidance: measured rasters need a threshold, while
included point/line layers without a buffer (including imported ones that already have a
grid mask) keep a warning in their chip and get a reminder when they are switched on or
set to Exclude/Add.

Run overlay prepares inputs automatically: features without a 0/1 grid are rasterized
(cell centers) without asking; point/line layers without a buffer are buffered by 100 m
(one grid cell) and then rasterized. Before an automatic buffer the checklist lists those
layers with **Other distance…** and a one-click **Buffer 100 m and run**. Earlier
identical buffers and grids are reused, the steps appear in the layer's preparation
history, and the layer keeps its name, mode and weight. Its original features stay in the
list just above it as a Reference layer named "<layer> · features", so they remain on the
map. The Buffer tool's distance defaults to miles. Rasters made from points or lines
cannot be buffered and are used as is (noted in the checklist). Selected
run visibility and legend are grouped above Reference (one result at a time). The
legend's layer-order button draws the result above all layers (default) or below them,
so Reference lines and points stay visible on top; this choice is remembered in the
browser and print previews follow it.
Each Run history card has icon buttons: **Show on map** (map), **Hide** (eye-off; a
stored flag, the run and its raster are kept), **Export** (download) and a trash icon
that deletes the run permanently after an in-place confirmation. Each button names its
action in a tooltip and for screen readers. **Hidden runs** (beside the Run history heading) filters hidden runs by
name, number or ID as you type; each can be **Restored** to the history or deleted
permanently. It uses the same list design as Open scenario. Visibility persists in
the database and is shared within this deployment (no user accounts yet). Closing a result in the Layers
panel only removes it from the map, not from history.

The upper-right Search icon uses optional Geoapify geocoding; configure the server
key as described in [search setup](../README.md#optional-services).
The header Print button (beside Save, or Ctrl/Cmd+P) opens a print preview: A4 or
Letter, landscape or portrait, current view or whole analysis area, legend, result
summary and sources. On the Compare page it prints the comparison report (see
[Comparing runs](#comparing-runs)).

## Theme and result colors

The interface uses a violet theme (`--accent` #5b4bb7) so controls stay distinct from
the blue result data: violet means something you can act on, blue means scores and Add,
dark grey means Exclude. Reference boundaries and labels use muted violet-greys; the
map hover outline is dark grey so it never reads as a high score (violet and blue look
alike to many color-blind users). Colors are CSS tokens in `style.css` (`--accent`,
`--ink`, `--muted`, `--line`); change `--accent` to retune the main color. Map land and
water fills and the layer palette are separate cartographic choices. New layers take Okabe-Ito
colors (orange, bluish green, vermilion, reddish purple, blue), which stay distinguishable with
red-green color blindness; sky blue (#56B4E9) is reserved for Open Water. Results use
scores from white (0) to dark blue (highest possible score), following ColorBrewer *Blues*, dark
grey for Excluded and a grey diagonal hatch for Insufficient data, on the map, in the
legend and in print.

## Map

The SVG map draws PostGIS state, county and neighbouring-country boundaries in
Mercator; cities, towns and villages can be switched on under Reference (loaded on
first use). Data layers and run results are server-rendered images for the current
view (EPSG:3857), refreshed after panning or zooming. Labels are placed inside their
polygons; the scale bar uses miles. Dragging keeps the view over Wisconsin. Clicking
the map summarizes the 100 m cell under the pointer: the place (county or city, town,
village), whether each workspace layer is present there (hidden layers are listed
dimmed), and, when a result is shown, the run's verdict and each input's points. Links
open the same spot in Street View or Google Earth in a new
tab; these are plain links and need no API key.

Reference also includes **Imagery (USGS)**, an optional, initially off aerial/satellite
basemap from [USGS The National Map](https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer).
It requests only visible Web Mercator tiles directly from USGS, needs no API key,
and displays USDA/USGS attribution. Internet access is required. Imagery dates vary
(the service describes CONUS NAIP imagery from 2017–2021); it is not live imagery.
The toggle is display-only, not an analysis input or part of saved scenario settings.
Boundaries remain interactive above it; research layers/results render above the
basemap. Failed requests show a Reference status; toggle off/on to retry.
Map services are free under the [National Map usage policy](https://www.usgs.gov/faqs/what-are-terms-uselicensing-map-services-and-data-national-map).

Maximum zoom-in matches imagery level z16 (256 CSS pixels per tile), calculated
from the actual SVG viewport size, including panel and window resizing. Buttons,
wheel zoom and fit-to-layer use the same limit. Maximum zoom-out remains an SVG
view width of 1600 (half the default magnification); the default width is 800.

## Analysis area

The map-pin button in the header opens the analysis area: the whole state, one or more counties, or one
or more cities, towns and villages. Cells count when their centers fall inside. The
chosen area is outlined with a dashed line and saved with the scenario.

## Layers and preparation

`Add` opens the catalog with two tabs: **Imported datasets** and **Prepared layers** (made
with the layer tools, newest first, with their preparation steps). New layers are
reference only. A prepared layer can be added again or deleted permanently (trash
icon, or Layer menu → Delete prepared layer…); deleting also removes the layers made
from it and is refused while a run or saved scenario uses them. One
switch per layer controls both display and overlay participation. Each layer's layer actions menu
holds its settings (color, opacity, point size or line width, mode, weight, invert,
preparation history; opacity, size and weight each pair a slider with a box for typing
the exact value; typed opacity and size are kept within the slider's range), Rename, Zoom to layer, the attribute table for vector layers,
and the preparation tools that accept it: Threshold, Buffer, Rasterize and Polygon to
point. Tools run as backend jobs and add a new layer; the source is never changed, and
the finished-job message names the next step. The proposed output name carries the setting
("Transmission Network · voltage > 115", "… · Buffer 2 km", "… · 100 m grid") and follows
it until you type your own; the assistant names its layers the same way.

To change a criterion later, open the layer's **Information** and choose **Prepare again…**
on a step. The step's tool opens on the same input with the recorded settings filled in
(for example Buffer 1 mi); after you edit and confirm, that step runs again and every later
step repeats with its recorded settings (a buffer's 100 m grid is made again, an earlier
threshold is reused). The workspace layer then uses the new result and keeps its name, mode,
weight, inversion and color; Undo switches back. The previous layers stay in Prepared layers.
An output named after the old buffer distance is renamed to the new one. When a step's input
was imported again, its warning offers **Prepare again with the new data…** with the same
settings. If the workspace changes while the steps run, the result waits in Prepared layers.

Each layer row shows a small symbol in the layer color for what the map draws: a dot
(points), a stroke (lines), a box (polygons), a 2×2 grid (0/1 or presence raster) or a
three-step ramp (measured values); hovering gives the full description. A chip before ⋯
shows how the next run uses the layer: **Exclude** (dark grey, like excluded cells on the
result map), **Add ×weight** (blue, like the score colors), or
struck through with *off* when the layer is switched off and therefore not counted.
Reference-only rows have a light grey background and show their chip only on hover or
focus. Clicking a chip opens a menu to change the mode; an included layer that still
needs a buffer or threshold shows ⚠ in its chip, and the menu links to the guidance.
Above the list, **Next run** summarizes the inputs (count, Exclude/Add) and any layers
without a buffer or needing a threshold; clicking it dims the layers the run will not use.

Safeguards for people without GIS training:

- A warning-triangle icon marks an included point or line layer without a buffer (it would only mark
  the 100 m cell under each feature), or a value raster that still needs a threshold.
  Including such a layer also shows a short explanation right away.
- Run overlay first opens a checklist when needed: value rasters without a threshold
  block the run (with a Threshold… button); points and lines without a buffer are
  listed with Add buffer… buttons and can still be run as they are; notes explain
  Exclude-only runs and all-zero weights.
- Features are converted to the 100 m grid automatically (Rasterize by cell center)
  before the run; an earlier conversion of the same layer is reused. The step appears
  in the layer's preparation history, and the layer keeps its name, mode and weight;
  its features stay above it as a "<layer> · features" Reference layer.
  Rasterize stays available in the layer menu for the "all touched" option. Clip, Intersect, Dissolve/Union, Repair and Reproject are
intentionally not offered: the analysis area, overlay, and import pipeline already
cover them.

## Scenarios and runs

Save writes a new immutable scenario version to the backend; a save based on an
outdated version is refused and offers to load the latest one. This browser remembers
the scenario it opened last and reopens it. A new browser starts from an unsaved
**draft** with five Reference context layers (Transmission Network, Primary and Secondary Roads,
Open Water, Population Center (density-based), Energy Generation (Power Plants)); a draft is stored only
on its first Save or Run overlay, so unused scenarios are not created. Save shows
"Not saved yet" as its tooltip on a draft. Undo and redo work on unsaved edits. The
header ⋯ menu holds:

- **New scenario…**: a named statewide draft, with or without the default layers.
- **Open scenario…**: saved scenarios, most recently saved first, filterable by name,
  with version, save time and run count; the open one is marked. The trash icon asks
  in place before deleting: a scenario without runs is removed; one with runs is
  retired and its runs move to Hidden runs, where they can be restored or deleted.
  Deleting the open scenario opens a new draft.
- **Save as copy…**: a new scenario with the current settings, including unsaved
  edits; the original stays at its last saved version and keeps its runs.
- **Export / Import settings (JSON)**: layers not in the catalog are skipped; save to
  keep the import.

Leaving a scenario (or an edited draft) with unsaved edits asks to Save (as a new version), Don't save or
Cancel. Switching is blocked while an overlay runs, and the new workspace starts
with a fresh undo history and no result shown (runs remain in Compare). Run overlay saves
pending changes, submits the saved version, shows progress and can be cancelled. The
header shows the latest run and marks it outdated when analysis settings change;
colors, symbols, opacity and order do not make it outdated. The map legend can hide
the result.

Compare lists every completed run from the backend. Select two runs for side-by-side,
swipe or difference comparison. The maps open fitted to the runs' analysis areas, and drag,
scroll and the Zoom in, Zoom out, and Fit buttons pan and zoom both maps together at the same scale. Swap
them, expand their settings, or show one on the map to inspect its cells.

## Not available yet

File upload and hand-drawn analysis areas are not available.

## Task progress and cancellation

Run overlay and preparation tools open the same compact progress card. It displays
the current step, backend-reported step percentage, elapsed time and completed steps.
Queueing/submission use an indeterminate indicator; percentages are not a time estimate
or a total-workflow percentage. **Keep waiting** minimizes it to a persistent task
button. **View progress** reopens an active Run.

**Cancel task** requests cooperative server cancellation and prevents subsequent
preparation/overlay steps from starting. **Cancelling** stays visible until the server
reports a terminal state. SQL/GDAL operations can take time to reach a checkpoint.
If completion wins the race, the result remains completed. Completed prepared layers
remain in the catalog; cancellation does not delete them. One manual workflow runs
at a time so its state and cancellation target remain clear.

Uncertain submissions retry with the same idempotency key. Lost status connections
show a warning and keep polling; failed cancellation requests offer Retry cancellation.
Preparation runs sequentially. Workspace edits during preparation prevent automatic
attachment and downstream overlay; retained outputs can be added from Prepared layers.
Editing during an already submitted overlay does not alter its saved input version,
and the displayed result can be marked outdated.

The coordinator currently lives in the browser. Leaving an active task shows the
browser's warning; closing/reloading does not cancel server work or restore its card.
Completed runs remain in history and prepared layers in the catalog. Durable workflow
reconnection is not implemented.

## Icon system

Lucide 0.468.0 SVGs replace font-dependent Unicode button glyphs. The subset and
license are served locally from `vendor/lucide/`; no CDN or font download is needed.
Static controls and dynamic menus use the same sprite. `uiIcon(name)` renders icons
for state changes such as Run/Cancel, save status, and regenerated layer rows.
Standard icons are 16–18 px; map controls use 20 px. Icon-only buttons retain
accessible labels, while primary actions retain English text. See
[icon maintenance](vendor/lucide/README.md).

## Interface design conventions

These decisions supersede older independent visibility/analysis controls:

- One layer switch controls visibility and overlay participation together for Add
  and Exclude layers. Reference-only layers never participate in overlay.
- Compact rows show switches, color swatches, names, and drag handles. Drag and drop
  reorders layers; Alt+Up/Down provides keyboard reordering without arrow buttons.
- Each layer's ⋯ menu opens that layer's settings in a floating panel (superseding
  the earlier single all-layers settings button). The main list does not expand.
- Reference state/county controls and legend swatches live in the left panel.
- Map metadata and limitations live under one information button. Remove map legend,
  north arrow, status banner, and duplicate helper text from the map canvas.
- Compact header and navigation prioritize the map. Load all contiguous US states
  with labels, but limit zoom-out and pan around Wisconsin.

The platform UI is English. Keep editing, data inspection, and result comparison
as distinct tasks, with details disclosed only when needed.


## Run exports and results by area

The result legend's download icon, and **Export** on each Run history card, offer the result raster
(GeoTIFF), a summary CSV and the results by county or municipality (CSV). All four are read from
the stored run, so they match it; the GeoTIFF keeps the run's codes (score ≥ 0, −1 excluded, −2 no
data, NoData outside the area), so exclusion and missing data are never 0. **Show results by
county / municipality** opens the table in the bottom drawer (also listed there as "Run NN · by
county"): sortable columns, totals equal to the run, a CSV link, and a click on a row zooms to that
area. Score columns appear only for runs with Add inputs. `npm run check:exports` checks the menu
and tables; `scripts/check_exports.py` checks the file contents against the stored summary.

## Comparing runs

Selecting two runs on the Compare page compares them cell by cell (`app/differences.js`, data
from `/api/comparisons`; [Backend](../docs/BACKEND.md#comparing-runs)). A is the baseline, B the
alternative; changes are B minus A, over the cells inside both analysis areas.

- **Difference** (beside Side by side and Swipe) shows one map in the comparison classes (newly
  eligible, newly excluded, higher, lower or same score, excluded in both, no data, only in one
  run) with a legend of each class's area. Clicking a cell adds its class to the popup.
- **What changed from A to B**, under the maps: the findings sentences, the compared area's
  statistics, the settings that differ, why the results differ (which Exclude layers account for
  newly excluded and newly eligible land, and each Add layer's part of the score change), and the
  change by county or municipality (sortable; a row zooms both maps).
- **Export** offers the comparison report (print / PDF) and the data behind it: a comparison
  summary CSV, differences by county and by municipality (CSV), and the difference raster
  (GeoTIFF). Downloads are named `run-NN-vs-run-MM-…`.
- **The report** (print preview; landscape Letter is five pages): key findings with maps A, B and
  the difference at one extent and scale; settings side by side, summary statistics, the transition
  table and both score distributions; a county map of the change in eligible area (percentage
  points, orange losses to purple gains) with all 72 counties; the 20 municipalities with the
  largest losses and gains (all of them in the CSV); why the results differ, and the method.

The assistant panel moves with the page and keeps its conversation; on Compare it answers about
the compared runs (see [AI assistant](#ai-assistant)). `npm run check:comparison` checks the panel,
Difference view, area tables and downloads with two fixture runs.

## History & compare

- Use a separate top-level page with a chronological run list and comparison area.
- Archive every successfully completed run as a separate immutable record, with
  its name, completion time, start-time settings, and result reference. Changes
  to the current draft must not modify earlier runs. Cancelled runs are not results.
- Select exactly two different completed runs; deselect one to replace it.
- Offer side-by-side maps and a draggable swipe overlay, with an option to swap A/B.
- Use the same extent, scale, and result color legend. Both real result views synchronize pan/zoom and fit their analysis areas.
  The Difference view, the Differences panel and the report add the numerical comparison.
- Keep parameter details in a collapsed section beneath the comparison maps.


## Address and place search

The map's upper-right Search button opens an English address/place search dialog.
Search is explicitly submitted (no autocomplete). Up to eight Wisconsin matches
are offered; selecting one zooms to its coordinates and adds a location marker.
Coverage depends on Geoapify's address/place index; not every attraction is indexed.
No-match, unavailable-service and missing-key states are shown in the dialog.

## AI assistant

The English-only chat panel (`assistant.js`) sends each message to `POST /api/assistant/turns`.
The server runs the six-stage controller on this tab's workspace draft
([Backend](../docs/BACKEND.md#assistant-turns)). Supported requests: add a dataset or prepared
layer, change a layer's visibility, mode, weight, inversion, color or opacity, set the analysis
area (state, counties or municipalities), run or show an overlay, prepare a layer with
Threshold and Buffer (for example "keep lines above 115 kV and buffer them by 2 km"),
change a recorded step of a prepared layer ("change its buffer to 3 km"), and answer how a
layer was made and where its data come from.

On the Compare page the panel answers about stored runs: "compare runs 113 and 114" or "compare
the latest run with the previous one" selects them; "how do they differ?", "which counties lost the
most eligible land?" and "why did Price County change?" are answered with the numbers of the
Differences panel; "show the difference map", "zoom to Dane County" and "export the comparison
report" change the page or open the report preview for you to print. None of these needs a review,
and none changes data. Map changes asked there are pointed to the Map tab. `npm run
check:assistant-compare` checks this in the browser with the API in test mode.

- Preparation steps appear one by one in the review, including the 100 m grid step added
  automatically for features. Each step runs as a job in the task card and can be
  cancelled; only the final layer is added to the map, and layers already made stay in
  Prepared layers if a later step fails. A changed step switches the map layer to the new
  result and keeps its name, mode, weight, inversion and color, like Prepare again.
- A question about a layer is answered from its recorded information only, without a
  review, and changes nothing.

- Layers can be named loosely ("add slope", "power plants"): the assistant searches the whole
  catalog, not only the map, and the review shows the full name of the layer it found. When
  several layers fit ("schools": public and private), it lists them and asks; nothing is
  chosen among them. "What slope layers do I have?" lists the matching catalog layers, marks
  each imported or prepared and says which are on the map.
- Every change appears first as a review card with before/after values. **Apply changes** lets
  the server write the draft; the page adopts it as one Undo step. Reject and Cancel change
  nothing. A manual edit made while a review is open retires that review.
- Running an overlay needs a second confirmation; progress and cancellation use the same
  Activity panel as a manual run.
- Without a configured model gateway the panel says so and the rest of the application works
  unchanged. A daily token cap stops new turns when it is reached.

Run `npm run check:assistant-ui` against an API started with `ASSISTANT_INTERPRETER=fixture`
(intent JSON instead of a model); see [Development](../docs/DEVELOPMENT.md).
