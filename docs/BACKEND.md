# Backend: catalog, preparation, scenarios and overlay

The FastAPI service (`backend/app`) connects the WisNuSite interface to PostGIS.
It serves manual use and the AI assistant, which calls the same services. Everything below runs in
the `api` container, built on the same pinned GDAL image as the import pipeline.

```sh
docker compose up -d --build --wait db api frontend   # open http://localhost:8080
```

Interactive API documentation: http://localhost:8000/docs.

Job submissions accept an Idempotency-Key: matching kind/request returns the original
job; reusing a key with different kind/parameters returns 409. Cancellation of a terminal
job leaves its status and cancellation flag unchanged. Running-job cancellation is
cooperative; clients must poll actual status rather than assume a request stopped work.
The manual task card and assistant runs use the same job endpoints; assistant turns are
described below ([Assistant turns](#assistant-turns)).

## Storage

| Schema | Contents |
| --- | --- |
| `imports` | Imported source tables, never modified. |
| `app` | `layers` (catalog), `scenarios` + immutable `scenario_versions`, `jobs`, `runs`, `schema_migrations`. |
| `derived` | Outputs of preparation tools: `<layer>_v` vector tables and `<layer>_r` raster tables. |
| `results` | One raster table per completed run. |

Migrations in `backend/app/migrations` run automatically at API startup, in order,
under an advisory lock. Rasters are stored in-db as 256 × 256 tiles on the shared
EPSG:3071, 100 m reference grid (6235 × 6358 cells, origin 236805.8355, 806700.9196).
Every raster read is checked against that grid; misaligned rasters are rejected.
Full-grid arrays are cached in memory (LRU, 3 GB) keyed by immutable table names.

## Catalog

At startup the API registers each imported dataset from `imports.dataset_registry`
into `app.layers`, reading names, publishers and source URLs from the import
reports (`data/processed`, mounted read-only at `/work`). Each layer records its
vector table, raster table, geometry type, feature count and raster semantics:

- `mask` — only 0 and 1 (plus NoData). Ready for overlay.
- `presence` — only 1; absence was stored as NoData by the source raster. Not a
  0/1 mask. Rasterize the features instead. Nine supplied layers are like this:
  Critical Habitat, Wild and Scenic Rivers, Inventoried Roadless Areas, Military
  Installations, Wildlife refuges, Heritage Sites, National parks, Other Parks,
  and Floodplain.
- `values` — continuous or categorical values. Use Threshold to make a mask.

Vector-derived presence rasters from the importer are masks by construction
(burned 1, background 0). Source rasters are classified by their actual values.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/catalog?q=` | Datasets and derived layers |
| `GET /api/catalog/{id}` | One layer with its attribute fields and lineage |
| `GET /api/catalog/{id}/info` | Information card: the layer, the imported dataset it started from (publisher, source, import report: file names, source CRS, feature counts, source cell size, grid and rasterization) and each preparation step with its parameters and results. Steps whose input was imported again or deleted since they ran are flagged. Local file paths are reduced to file names. Curated documentation comes from `config/catalog/layer_metadata.csv` ([Data import](DATA_IMPORT.md#dataset-documentation)), and `layer.note` is the user's note |
| `PUT /api/catalog/{id}/note` | `{note}` (up to 4,000 characters) saves the note on a catalog layer, shared by every scenario that uses it; a blank note removes it |
| `GET /api/catalog/{id}/features` | Attribute rows (paged) |
| `GET /api/catalog/{id}/identify?lon&lat&tolerance` | Features near a click, or the cell value |
| `GET /api/cell?lon&lat&layers=id,id…` | For the 100 m cell under a point: each layer's state there (`present`, `absent`, `nodata`, or a value). Masks and value rasters report the cell value; features-only and presence-only layers report whether a feature touches the cell. |
| `DELETE /api/catalog/{id}` | Permanently delete a prepared (derived) layer, every layer made from it and their `derived.*` tables. 422 for imported datasets; 409 while a run, the current version of a saved scenario or a running preparation step uses any of them |
| `GET /api/catalog/{id}/extent` | WGS84 bounds of the features (or of the 1-cells) for "zoom to layer" |
| `GET /api/catalog/{id}/render.png?bbox&width&height&color&opacity&size&line` | Map image for an EPSG:3857 view; `size` = point diameter, `line` = line width (px) |
| `GET /api/boundaries/municipalities` | Cities, towns and villages (GeoJSON) for the reference map and analysis-area selection |

Map images are rendered for the browser's current view in Web Mercator, which maps
linearly onto the SVG map. Masks show the share of 1-cells under each pixel (with a
minimum opacity so thin lines stay visible). When zoomed in beyond the
100 m grid, vector layers are drawn from their features instead. Point layers are
always drawn from their features, as round symbols of the chosen size with a 1 px dark grey outline (at the layer opacity) at every zoom.

## Preparation tools

`POST /api/tools/{threshold|buffer|rasterize|point}` with
`{source_layer_id, name, params}` validates the request, queues a job and returns it
(202). The job creates a new derived layer; the source is never changed. Its
`lineage` lists every operation with parameters, source layer and source version.

| Tool | Input | Output |
| --- | --- | --- |
| Threshold | Features: attribute conditions on numeric or text fields (text: = and ≠ only). Raster: `pixel_value` conditions. AND/OR. | Matching features (vector), or a 0/1 mask with NoData preserved. Features with a missing value in a condition field never match; their count is reported. |
| Buffer | Features only; rasters cannot be buffered (422). | Buffered polygon features, rasterized automatically before overlay. Maximum 100 km. Lines are buffered in two steps (0.5 m, then the rest of the distance): GEOS line buffers can leave false holes, for example cells 915 m from a road missing from its 1 mi buffer. |
| Rasterize | Features. | 0/1 mask; cell-center rule by default, `all_touched` optional. Overlapping features count once. |
| Polygon to point | Polygon features. | One point per polygon with its attributes: the centroid (`method: centroid`, may fall outside a concave polygon) or a point guaranteed inside it (`method: inside`). |

Field names and operators are whitelisted against the table's actual columns; values
are bound as query parameters. No arbitrary SQL, expressions or code are accepted.
Density within radius was removed at the owner's request (2026-09-30); layers it
created earlier remain in the catalog with their lineage.

## Scenarios

`POST /api/scenarios` creates version 1. `PUT /api/scenarios/{id}` with
`base_version` creates the next immutable version, or returns **409** when another
save happened first. Specs are validated: known layers, unique instance IDs, modes
`reference | exclude | add`, weights 0–100, colors, opacity, point size (2–24 px) and
line width (1–12 px), and the analysis area `scope`:
`{"kind": "state" | "county" | "municipality", "ids": [GEOIDs]}`. Unknown area IDs are
rejected; the legacy value `"wisconsin"` is read as the statewide area.

`GET /api/scenarios` lists up to 100 scenarios, most recently saved first.
`DELETE /api/scenarios/{id}` removes a scenario that has no runs. A scenario with runs
is only marked deleted (`deleted_at`, migration 004) and its runs are hidden, so they
stay reproducible until deleted themselves; deleting the last run of such a scenario
removes the scenario too. Deleted scenarios
are not listed, opened, saved or run (404); deletion is refused (409) while one of its
overlays is queued or running.

The spec keeps display settings (color, opacity, symbols, order) with analysis settings, but
only visibility, mode, weight, invert and scope affect results: one layer switch
controls both display and participation, and reference layers never participate.

## Workspace drafts

A workspace draft is the unsaved state of one browser tab, stored so server tools (and the
assistant)
see what the user sees. `POST /api/workspaces` creates a draft (`name`, `spec`, optional
`scenario_id` with `base_version`) at revision 1. `PUT /api/workspaces/{id}` must name the
`revision` it read; it bumps the revision by one, or returns **409** with
`current_revision` when another write happened first. `GET` returns the draft. Specs use
the same validation as scenario saves. Drafts are not history: a save still creates a
scenario version, and drafts untouched for 14 days are pruned on the next create
(migration 005).

The browser pushes every state change (edits, Undo/Redo, opening a scenario) after a
250 ms debounce, one request at a time. Each tab keeps its draft ID in `sessionStorage`; a
duplicated tab hits 409 on its first write and forks a new draft.

## Assistant interpreter

`backend/app/assistant/` holds the server-side assistant. The interpreter turns one request plus the observable
workspace into an intent with a single forced `submit_intent` tool call through the
LiteLLM gateway. It never executes anything. Prompt, tool and intent schema live in
`intent_contract.json`, which the Node evaluation interpreter also reads;
`tests/fixtures/interpreter_bodies.json` holds golden gateway requests, and both the Node
check and pytest require byte-for-byte equal bodies. Changing the contract means
regenerating that fixture and rerunning the evaluation suites.

Configuration (environment of the `api` service): `LITELLM_BASE_URL` and
`LITELLM_MASTER_KEY` enable it; optional `ASSISTANT_MODEL_ALIAS` (default `wisnusite-eval`),
`ASSISTANT_MAX_OUTPUT_TOKENS` (2048), `ASSISTANT_TIMEOUT_S` (60),
`ASSISTANT_REASONING_EFFORT` and `ASSISTANT_DAILY_TOKEN_LIMIT` (200000). Without the
first two, `GET /api/assistant/status` reports `{"enabled": false}` and manual features are
unaffected. Every request reserves a conservative token bound in `app.assistant_usage`
(migration 006) before any network call and settles to provider usage afterwards;
pending and unknown requests keep counting, and the cap resets at 00:00 UTC. There are no
retries, and provider error bodies are never passed on.

## Assistant turns

`POST /api/assistant/turns` (`workspace_id`, `request`, optional clarification `history`)
starts one turn on a tab's workspace draft; one turn per draft runs at a time. The
controller runs in a background thread (`assistant/turns.py`) and the browser polls
`GET /api/assistant/turns/{id}`. A turn pauses and reports `waiting_for` at three points:

- `review`: the plan, answered with `POST …/review` (`review_id`, `digest`, `decision`).
- `run_confirmation`: answered with `POST …/confirm` (`approved`).
- `display`: the browser shows the run, then acknowledges with `POST …/display`
  (`run_id`, `shown`).

`POST …/cancel` wakes any wait and reaches the controller's next check; during an overlay
the controller cancels the job. An unanswered review or confirmation ends the turn after 15
minutes without acting. Turns live in the API process (single worker) and are forgotten
an hour after they finish. Drafts and jobs stay in the database, so a reloaded page
reconnects to a running turn. Setting `ASSISTANT_INTERPRETER=fixture` is a test mode in
which the request text is the intent JSON; it is never set by default.

## Assistant controller

`controller.run_staged` is the six-stage workflow (Understand, Ground, Plan, Execute,
Validate, Explain) with `contracts.py` (intent validation, exact-name grounding, planning),
`review.py` (plan approval bound to a review ID and payload digest) and `explain.py`
(explanations built only from observed workspace state). The host supplies
`interpret(request, context)`, `execute(operation)` for the tools, `review_plan(review)`
and `cancelled()`. The code
is the port of the evaluated JavaScript controller, which was retired after the two
produced byte-identical results on every offline v2 case. `values.py` keeps the
JavaScript value semantics that parity depends on (missing versus null, number
formatting, digest serialization), so keep using it when changing explanations.

The Node evaluation harness drives this code through `bridge.py`, a JSON-lines stdio
protocol (`python -m app.assistant.bridge`, run from `backend/`).
`evals/assistant/staged/controller.cjs` and `contracts.cjs` are thin clients with the old
call signatures, so evaluation always tests the production controller.

`server_tools.ServerTools` is that tool interface on real data, for one workspace draft
and one turn:

- Every write is a compare-and-swap on the draft revision from the controller's last
  read, so a browser edit that lands in between is kept and the assistant's edit stops
  with `stale_workspace`.
- An added layer gets the same palette color and defaults as one added by hand, and goes
  on top of the list.
- Counties answer to "Dane County" or "Dane". Municipalities are named "Town of Lincoln";
  names that repeat also carry the county ("Town of Lincoln, Adams County"), so an
  ambiguous request gets a list of candidates.
- The overlay runs through `overlay.start`, the same function as `POST /api/runs`, with
  an idempotency key per turn, so a retried turn cannot start a second job.
- An overlay request stops before any write with `unsaved_changes` when the draft differs
  from its saved version, or when the same request also changes the map. The assistant
  never saves on its own.
- `get_job` waits up to 20 s for a final status and returns early when the user cancels.
- The Run confirmation (`confirm_run`) and showing a run on the map (`display`) belong to
  the browser and arrive as host callbacks. A run counts as shown only after the browser
  acknowledges it.
- `threshold`, `buffer` and `rasterize` submit the same jobs as `POST /api/tools/{tool}`
  (`tools.submit`), with the output name the interface would propose and one idempotency
  key per step. `get_layer` returns a catalog layer with its fields and lineage,
  `set_source` points a map layer at another catalog layer (every other setting stays),
  and `describe_layer` returns `GET /api/catalog/{id}/info`.
- `get_workspace` also returns `layer_fields`: the number and text fields of each feature
  layer on the map (at most 50 per layer), so the interpreter can name the field a threshold
  refers to, and `catalog_names`: the names of every imported and prepared catalog layer
  (repeated names once), so a request can name a layer that is not on the map.

Comparing runs (intent contract version 4). A turn carries the page it was typed on and, on the
Compare page, the two runs compared there (A first). There the interpreter also sees the newest 30
visible runs (number, name, scenario version, date, area, input count) and the selected pair.
`select_runs` names two runs by number, exact name, or `latest` / `previous` (by run number); a
name shared by several runs gets a clarification listing them. `compare_runs` answers with focus
`overview`, `settings`, `areas` (county or municipality, losses or gains) or `why` (optionally for
one named area) from `comparison.py`, without a plan review. `set_compare_view` (side, swipe,
difference, or zoom to an area) and `open_comparison_report` are browser callbacks
(`compare_view`), counted only when the page acknowledges them, like showing a run. Comparison
actions cannot be mixed with map changes, and map changes asked on the Compare page are refused
with a pointer to the Map tab, so nothing changes out of sight.

Finding layers (intent contract version 3). A map or catalog layer is found by its exact name
first. Otherwise by its words: every word the user used (singular and plural agree, filler
such as "the" or "layer" is ignored, long words also match a near spelling) must appear in the
name. One layer found that way is used, and the plan review shows its full name before anything
changes. An imported dataset is preferred to its prepared versions ("<dataset> · <steps>") unless
the user names a step. Several layers with the words, or only layers sharing some of them
(ranked by their rarer words), go back to the user as a clarification listing them; nothing is
chosen among them. Places (counties, municipalities) still need an exact name or alias.
`find_layers` (optionally with a query) answers which catalog layers exist, marks each imported
or prepared and says which are on the map; like `describe_layer` it needs no approval and must
be asked on its own.

Grounding also gets the user's request text: a target the interpreter gives by an ID the user did
not write is accepted only when a name the user used fits that one item; otherwise every item with
that name is offered in a clarification (two "Major Roads" on the map, or prepared layers sharing a
default name).

Preparation through the assistant (intent contract version 2):

- `prepare_layer` names a layer on the map or a catalog dataset and lists Threshold, Buffer
  and Rasterize steps. Grounding checks each step against what the previous one produces:
  threshold fields must exist with a matching type (a raster's conditions apply to the cell
  value), only features can be buffered or rasterized, distances are limited to 100 km.
  When the result would still be features, a Rasterize step (cell center) is appended and
  marked as automatic in the review. Only the final layer is added to the map.
- `redo_step` repeats one recorded step of a map layer with the requested changes, then
  the later steps with their recorded settings, and switches that layer to the result, as
  Prepare again does in the browser. A step that would not change asks instead.
- `describe_layer` reads the layer record and needs no approval; it must be asked on its own.
- Each step is one job, polled to a final state. Its output must record exactly the
  approved tool, input and settings (and a grid must be overlay-ready), otherwise the turn
  stops with `validation_failed` and the layer is not used. Layers made before a failure or
  cancellation stay in Prepared layers and are listed in the explanation.

## Overlay runs

`POST /api/runs {scenario_id, version}` (optionally with an `Idempotency-Key` header)
validates that every participating layer is a prepared mask, then queues a job. A run
always uses the stored version, so edits made while it runs cannot change it.
`POST /api/jobs/{id}/cancel` cancels cooperatively; cancelled and failed jobs never
become runs.

For each cell inside the analysis area, with each input's 0/1 value `b`:

```text
effective   = invert ? 1 - b : b                  (valid cells only; NoData stays NoData)
excluded    = any Exclude input has effective = 1
no data     = not excluded and any input is NoData
score       = Σ weight × effective over Add inputs (eligible cells only; not normalized)
```

Decisions for the open items in the [feature specification](SYSTEM_FEATURES.md):

- **Analysis area:** cells whose centers fall inside the chosen polygons: the
  Wisconsin state polygon (`admin.states`, STATEFP 55), a union of counties, or a
  union of cities, towns and villages (`admin.municipalities`). The run summary
  records the area and its Web Mercator bounds, which the comparison view fits.
- **NoData precedence:** a known exclusion outranks missing data; otherwise any
  NoData input makes the cell "insufficient data". NoData is never treated as 0.
- **Weights:** non-negative, at most 100, raw sum. All-zero Add weights produce a
  warning, not an error. Runs with only Exclude layers produce an eligibility mask
  (`scored: false`).
- **Buffer boundary:** buffers use GEOS geometry on the features; rasterizing the
  buffered polygons then counts cells by their centers.

The result raster stores the score (≥ 0) for eligible cells, −1 for excluded, −2 for
insufficient data, and NoData outside the area. `summary` holds cell counts, the score
distribution, per-input counts and warnings; `algorithm_version` is `overlay-v1`.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/runs` | Completed runs, newest first |
| `GET /api/runs/{id}` | Run with its frozen spec, inputs and summary |
| `GET /api/runs/{id}/render.png?bbox&width&height&outline` | Result image (optionally with county outlines): scores from white (0) to dark blue (maximum), following ColorBrewer *Blues*, one mid blue for unscored (Exclude-only) runs, Excluded in dark grey, Insufficient data as a grey diagonal hatch |
| `GET /api/runs/{id}/cell?lon&lat` | Per-layer 0/1, effective value and contribution at one cell |
| `GET /api/runs/{id}/export.tif` | The stored result band as a GeoTIFF (float32, EPSG:3071, 100 m, DEFLATE), cropped to the analysis area: score ≥ 0, −1 excluded, −2 insufficient data, NoData outside; run ID, scenario version, algorithm and encoding in the file metadata |
| `GET /api/runs/{id}/summary.csv` | The run, its cell counts and areas (mi²) by status, the score distribution and the inputs |
| `GET /api/runs/{id}/areas?kind=county\|municipality` (and `areas.csv`) | Per county or municipality: cells, eligible, excluded and no-data cells, areas, eligible share, mean and maximum score of eligible cells. Cells count by their center, like the analysis area; cells in no listed area form a last row, so the totals always equal the run. Municipality boundaries overlap by about 0.03%; such a cell is counted once, in the later GEOID |

## Comparing runs

Areas in every table, CSV, report and assistant answer are square miles (`exports.CELL_MI2`: one
100 m cell is 0.003861 mi²); CSV columns end in `_mi2` and keep 4 decimals, so a single cell still
shows. On screen an area has 3 decimals below 1 mi², 2 below 10 mi², and none above.


`backend/app/comparison.py` compares two stored runs cell by cell; run `a` is the baseline and
`b` the alternative, and every change is B minus A. Both runs are on the one EPSG:3071 100 m grid,
so nothing is resampled. Only cells inside both analysis areas are compared; cells inside one
only are counted as their own class. Eligibility is always comparable; scores are compared
directly when both runs have the same highest possible score, otherwise as a share of it. A pair
of runs never changes, so its comparison is cached (32 pairs; the class grid in the array cache).
Design and rationale: [Comparing runs](COMPARE_DESIGN.md).

Cell classes (also the codes of the difference GeoTIFF; 0 is outside both areas): 1 newly
eligible, 2 newly excluded, 3 higher score, 4 lower score, 5 same score, 6 excluded in both,
7 no data in A or B, 8 only in A, 9 only in B.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/comparisons?a&b` | Settings difference (inputs matched by catalog layer: added, removed, mode, weight, inverted, newer data), statistics over the compared area (per run and the change, class counts, a 3 × 3 transition table), attribution, and the findings sentences |
| `GET /api/comparisons/areas?a&b&kind=county\|municipality` (and `areas.csv`) | Per area: eligible mi² in A and B, the change in mi² and percentage points, newly eligible and newly excluded mi², mean scores; the totals equal the per-run area tables |
| `GET /api/comparisons/explain?a&b&kind&geoid` | Attribution within one county or municipality |
| `GET /api/comparisons/render.png?a&b&bbox&width&height&outline` | The difference map in the class colors |
| `GET /api/comparisons/summary.csv?a&b`, `difference.tif?a&b` | Downloads: the comparison summary; the class grid cropped to the areas, with both runs in its metadata |

Attribution is exact, from the inputs each run recorded: newly excluded cells are counted under
each Exclude input of B that covers them, newly eligible cells under each Exclude input of A that
covered them (or as lacking data in A), and because a score is Σ weight × input, each Add input's
part of a score change is `w_B·e_B − w_A·e_A`; the parts add up to the total change. The findings
are template sentences filled from these numbers; the Compare page, the report and the assistant
show the same sentences. The first comparison of a statewide pair reads every input from PostGIS
(about 4–16 s with 7–14 inputs); cached, it returns in about 0.2 s.

## Known data issues

- Transmission line `voltage` uses **−999999** for unknown values instead of NULL.
  `voltage > 115` excludes them naturally; conditions such as `< 115` would not.
- `Wetlands` (NLCD) and `Slope` rasters are valid only inside Wisconsin, so
  derived layers from them are NoData outside the state.
- `Slope` holds percent rise (not degrees) and needs a threshold before overlay.
- Some layers declare a generic geometry type; the catalog reports the dominant one.

## Tests

```sh
docker compose exec api python3 -m pytest -q -p no:cacheprovider tests   # hand-checked overlay math, scope validation, symbols
python scripts/check_api.py                     # API end to end: tools, extent, validation, 409, idempotency, run, explanation, county area
node scripts/check_preparation.cjs              # UI end to end: tools → overlay → explanation → comparison
node scripts/check_map_first.cjs                # map, layer images, versioned save, reload, mobile
node scripts/check_boundaries.cjs               # boundaries, municipalities, attribute table, no boundary popup, error/retry
node scripts/check_icons.cjs                    # local Lucide sprite, dynamic icons, accessibility markup, mobile
npm run check:exports                           # run export menu and results by area (one fixture run)
npm run check:comparison                        # Compare page: Difference view, Differences panel, areas, downloads (two fixture runs)
npm run check:assistant-compare                 # the assistant on the Compare page (API in fixture mode)
```

Run `scripts/check_exports.py` inside the API image, which has GDAL ([Development](DEVELOPMENT.md#verification)).

Install browser-test dependencies with `npm ci`; see [Development](DEVELOPMENT.md).

## Not yet implemented

- File upload and hand-drawn analysis areas; Top-N ranking of cells.
- A dedicated restricted database role; the API uses the database owner login.
- Cleanup of tables left by cancelled jobs.

## Operational scope (reviewed 2026-09-30)

The current runner is a two-worker in-process thread pool, not a separate durable
worker service. Restart recovery marks queued/running jobs failed; it does not
resume them. PostgreSQL stores job state and immutable completed run data.
The SVG frontend consumes viewport PNG images, not MVT or XYZ raster tile endpoints.
Lucide changes are frontend assets only and do not alter API or calculation contracts.
See [Development](DEVELOPMENT.md#known-gaps) for remaining release work. Dataset permissions are
not enforced by the API: catalog, geometry/attributes, rendering, cell queries and exports can
expose imported data or derivatives. Removing a layer from the interface or hiding a run does
not restrict direct endpoint access. Use a separate cleared demo database and follow
[Dataset rights](DATA_RIGHTS.md) before hosting a populated service.

# Run list visibility and optional search

`PATCH /api/runs/{run_id}/visibility` accepts `{"hidden": true}` to remove a run
from the list or `{"hidden": false}` to restore it. Migration 003 adds the flag.
Runs, jobs, scenario versions and result rasters remain unchanged. Unknown IDs
return 404. Visibility is shared across the deployment until user accounts exist.
`GET /api/runs` lists visible runs; `?hidden=true&q=...` searches removed runs by
name, exact run number or ID, returning up to 200 matches. Direct run, render and
cell endpoints still work for hidden runs.

`DELETE /api/runs/{run_id}` permanently deletes a run: its row, its overlay job and its
`results.*` raster table. It cannot be undone; unknown IDs return 404.

`GET /api/search?q=...` proxies Geoapify geocoding for Wisconsin. Configure
`GEOAPIFY_API_KEY` in `.env`; without it the endpoint returns 503 with setup guidance.
The provider key is never returned. See [search setup](../README.md#optional-services).

## Search provider

Provider: [Geoapify geocoding](https://apidocs.geoapify.com/docs/geocoding/forward-geocoding/).
As checked 2026-09-30, the [Free plan](https://www.geoapify.com/pricing/) includes
3,000 credits/day, up to five requests/second, without a credit card. A normal
geocoding request costs one credit. Other uses of the same key share its quota.
The backend spaces new requests by at least 0.3 seconds and caches up to 500 queries
for 24 hours in memory. This limiter is per process; a multi-worker deployment must
use a shared limiter/cache. No paid subscription is activated by the application.

The key remains on the backend. Search text is sent to Geoapify only on submission;
do not enter confidential information. Search results credit Geoapify and OSM.
`GET /api/search?q=...` is the provider adapter; UI and map code need not change
if another provider is selected. Live provider acceptance requires the deployer's key.
