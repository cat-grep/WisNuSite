# Wisconsin nuclear siting screening system: feature specification

Reviewed 2026-12-08. This specification records agreed frontend workflows, scenario
models and backend contracts. It includes implemented and planned features; consult
the frontend and backend guides for actual availability.

The current interface uses native JavaScript/SVG, not React/MapLibre. Layers and
results connect to the backend; Lucide SVGs are bundled locally. The AI assistant runs the
six-stage controller on the server for finding, adding, changing and preparing layers, repeating a
recorded step, describing how a layer was made, setting scope and running overlays, and on the
Compare page for comparing two runs (live-model evaluation of the version 3-4 actions is pending).
Areas are reported in square miles.

## 1. Purpose and scope

Users create, modify, execute, explain and compare preliminary Wisconsin nuclear
siting scenarios through the interface or AI conversation. Both entry points use
the same scenario and backend services.

- Statewide analysis uses EPSG:3071 and a 100 m grid matching the origin, extent,
  rows and columns of `WI_AP1000_20mi_EPSG3071.tif` exactly.
- PostgreSQL/PostGIS stores vectors, scenarios and records; PostGIS Raster stores
  analysis pixels.
- Results are relative screening outcomes under specified assumptions, not
  licensing decisions, engineering feasibility findings or buildable parcels.
- Document retrieval, regulatory citations and AI literature recommendations are
  outside the current scope. MCP and Multi-Agent are deferred.
- Core UI functions require no model API key; configuring a model enables AI operation.

## 2. Interface layout

```text
Scenario name | Save | JSON import/export | Undo/redo | Area | Run
-----------------------------------------------------------------
Left: Layers and legend | Center: Map          | Right: AI chat
Add/upload             | Basemap and queries  | Conversation
Visibility and style   | Sources and previews | Changes/clarification
Menus/floating settings| Results/differences  | Job status
-----------------------------------------------------------------
Bottom: attribute table | Compare: separate tab | Cell details: click map
```

Side/result panels can collapse. Layer selection, table selection and map navigation
are linked. A new browser starts an unsaved default draft, stored on its first Save or
Run overlay; the same browser reopens its stored scenario ID. The header ⋯ menu offers
New scenario, Open scenario (with delete) and Save as copy.

## 3. Left panel: layers and legend

### 3.1 Adding and managing layers

- Search database layers by name, type and category; inspect source, version,
  fields and extent before adding.
- Support local uploads; rename display names, remove layers and zoom to their extent.
- Initially place vectors above rasters; allow subsequent reordering.
- Legends reflect actual symbols, colors and values, with loading/processing/error states.
- Manage a dataset's vector/raster as one logical layer with explicit display and
  analysis sources, avoiding duplicate scoring.
- Warn when adding a duplicate dataset. Allow intentional independent instances
  with different criteria and label the distinction.

### 3.2 Separate display settings from analysis settings

| Control | Behavior |
| --- | --- |
| Layer toggle | Controls visibility and Add/Exclude participation together; Reference only never scores |
| Color/symbol | Point, line and polygon symbols; raster ramps or category colors |
| Opacity/order | Visual changes only; scores remain unchanged |
| Analysis participation | Determined by the layer toggle and mode, without a second toggle |
| Analysis mode | Reference only, Exclude, Add |
| Layer menu | Style/mode/weight/invert settings, Information and compatible independent preparation tools |
| Layer information | Source dataset (publisher, product, source link, year, description, preprocessing before import, limitations, imported files, CRS, source cell size, grid conversion) and every preparation step with its parameters and results; warns when a step's input was imported again or deleted. **Prepare again** repeats a step with its recorded parameters filled in for editing, then repeats the later steps unchanged; the workspace layer switches to the result (one Undo step) and the old layers stay in the catalog. A note per layer, shared across scenarios |

Reference-only layers remain visible/queryable without contributing to analysis.
Previous settings can be retained when switching back to analysis.

### 3.3 Threshold conditions

- Vector: select real attributes, for example transmission `voltage > 115 kV`.
- Raster: choose a band and pixel condition, for example slope `≤ 12`; confirm units
  from the catalog.
- Numeric operators: `>`, `≥`, `<`, `≤`, `=`, `≠`, ranges; show endpoint inclusivity.
- Categories: equals, not equals, membership in a list; show valid values/types/units.
- Support multiple AND/OR conditions with explicit grouping and precedence.
- Missing values do not automatically match or fail; show counts and handling settings.
- Preview conditions, matching feature/pixel counts and spatial output; identify zero matches.
- Frontend/backend validate fields, types, operators and units; reject arbitrary SQL.

### 3.4 Vector buffers and spatial indicators

- Enable/disable buffers, with distances in meters/kilometers; calculate in metric EPSG:3071.
- **Apply source thresholds first, then buffer matching features.**
- Preview buffer parameters; no implicit buffer is applied when disabled.
- Explain cell-center versus all-touched rasterization and their effects; retain
  the default `all_touched=false`.
- Overlapping buffers remain 1 and do not score repeatedly within one layer.
- Reserve distance and coverage-fraction indicators: generate the indicator first,
  then threshold it. Do not directly add continuous indicators to the current
  weighted model. Display derivation methods and threshold units.
- Imported presence rasters do not represent new thresholds/buffers; recompute from
  vectors or use a cache with matching parameters.

## 4. Agreed analysis model

Processing order: **source filtering → spatial processing (such as buffer) →
indicator threshold/shared-grid binarization → optional 0/1 inversion →
Exclude/Add → result validation**.

### 4.1 Binarization and modes

- Each participating layer produces a binary surface: matching cells are 1;
  nonmatching cells with valid data are 0.
- Missing data remain NoData, never silently converted to zero.
- Vectors without thresholds may be rasterized by feature presence. Confirm the
  meanings of 0, 1 and NoData in already-binary rasters.
- Categorical/continuous rasters require explicit binary rules; never silently use
  "nonzero means 1."
- Exclude removes cells equal to 1; with a buffer, this is the buffered area of
  threshold-matching features.
- Add multiplies the binary value by the specified weight. Weight applies only to Add.
- Both vector and raster inputs use the same weighted-sum formula.

### 4.2 Formula

Each criterion has an **Invert 0/1** toggle, off by default, applicable to binary
surfaces derived from either vectors or rasters.

| Original | With inversion |
| --- | --- |
| 0 | 1 |
| 1 | 0 |
| NoData | NoData |

Invert only valid cells within the analysis area. Do not extend data coverage or
fill missing values. Outside cells never participate. For valid cells:
`effective_binary = invert ? 1 - binary : binary`.
Both Exclude and Add use effective_binary, not the original binary value.

For example, filter transmission voltage > 115 kV, buffer by 5 km, binarize, then
invert. Valid cells outside the buffer change from 0 to 1. Exclude removes those
outside cells; Add assigns them the selected weight. This does not change the
voltage condition to ≤ 115 or modify the source data.

Show the toggle and a textual/map preview of cells currently equal to 1. Reversing
display colors differs from inverting analysis. Inversion marks existing results
outdated and supports undo/redo. Store invert in scenarios, cache identifiers, run
records and exports. Cell explanations show original value, inversion setting,
effective value and contribution. AI can operate the same toggle.

For cells c with sufficient data inside the analysis area:

```text
excluded(c) = any Exclude layer has effective_binary(c) = 1
score(c)    = Σ [Add layer weight × effective_binary(c)], for nonexcluded cells
```

Version one uses a raw sum, not automatic normalization. Weights 2, 3 and 5 have a
possible maximum of 10. Distinguish excluded, insufficient-data and valid zero-score
cells; exclusions must not enter zero-score rankings. Weight limits, all-zero
weights, Exclude-only analysis and combined NoData behavior are specified in Section 11.

### 4.3 Example

```text
Layer: Transmission lines
Threshold: Voltage > 115 kV
Buffer: 5 km
Mode: Add
Weight: 3

Result: Cells within 5 km of matching lines receive 3 points under the chosen
rasterization rule. Other valid cells receive 0. In Exclude mode, cells equal
to 1 on the same binary surface are excluded instead.
```

## 5. Central map and local inspection

- Pan, zoom, scale bar, coordinates, basemap switching and fit to analysis area.
- Feature attributes and raster value/unit/NoData/result inspection.
- Select statewide, existing regions or a drawn analysis area; clearly show scope.
- Changing the map viewport does not automatically change analysis scope.
- Preview thresholds, buffers and binary surfaces.
- Preserve original point/line/polygon detail locally; facility points have no
  implicit statewide buffer.
- Link result-table selections and map locations; synchronize ramps and legends.

## 6. Local data uploads (planned)

These are requirements for future work; the current UI does not accept file uploads.
Source rights and retention must be reviewed before implementing a public upload workflow.

- File selection, supported formats/sizes, progress, cancellation and success/error messages.
- Target formats: GeoJSON, GeoPackage, Shapefile ZIP with sidecars, GeoTIFF. Mark
  each format available only after implementation.
- Let users select layers/bands in multi-layer/multi-band files.
- Check CRS, geometry, fields, pixel type, resolution, NoData and extent.
- Users may explicitly assign missing/incomplete CRS; AI must not guess from filenames.
- Automatically reproject, repair and align, with processing summaries, exclusions
  and warnings.
- Distinguish workspace-only, temporary and reusable saved data; explain removal/lifecycle.
- Explain backend transfer, storage and retention. AI cannot select unauthorized local files.
- Preserve originals and provenance; avoid duplicate imports of existing versions.

## 7. Scenarios, jobs and results

### 7.1 Scenario management

- Create, save, reopen, copy and rename scenarios.
- Store layer instances, data versions, analysis sources, thresholds, buffers,
  binarization, modes, weights, scope and NoData rules.
- Save/link display settings while distinguishing visual from analytical changes.
- Undo/redo both UI and AI actions, with readable before/after summaries.
- Analysis-setting or participation changes mark results outdated; color, opacity
  and order changes do not require rerunning.
- Executed versions are immutable; changes create new versions. Reproduction does
  not require another LLM call.

### 7.2 Analysis jobs

- Provide Run in the left panel or shared toolbar, calling the same operation.
- Before execution summarize scope, inputs, conditions, weights and NoData rules.
- Validate source availability, fields, units and grid alignment; identify controls
  needing correction.
- Run asynchronously with queued/running/completed/failed/cancelled states;
  prevent duplicate jobs from repeated clicks.
- Support cancellation and appropriate retries, with understandable layer-specific errors.
- Allow editing a new version during execution; results remain tied to the submitted version.
- Cache by data, scope, parameters, grid and algorithm version, distinguishing scenarios.

### 7.3 Explanation and comparison

- Add completed results as layers labeled with scenario version and execution time.
- Show eligible, excluded and insufficient-data counts and score distributions.
- Clicking a cell shows each layer's threshold outcome, binary value, weight,
  contribution and exclusion reason.
- Provide Top-N and sortable results; a ranked 100 m cell is not a buildable parcel.
- Compare scenarios by parameters, score-difference maps, rankings, eligibility and NoData
  (implemented for two runs: settings difference, a difference map in cell classes, eligibility
  and NoData changes, differences by county and municipality; rankings are not).
- Compare cells directly only on compatible grids/scopes. Do not subtract excluded
  or missing values as zeros.
- Export scenario JSON, result tables, spatial outputs and maps with legends (implemented: scenario
  JSON, run GeoTIFF, summary and per-area CSV, printed maps, the comparison report and its CSV and
  GeoTIFF downloads),
  versions and processing metadata.
- Provide a presentation reset without silently deleting saved scenarios or sources.

## 8. AI conversation and consistent operations

### 8.1 Feature parity

AI should support layer search/add/remove, visibility, color, opacity, order,
navigation, thresholds, buffers, modes, weights, scope, run/cancel, scenario saving,
comparison and export. File-selection/download actions use UI handoffs.

- Share operation contracts, validation and authoritative state with the UI.
- Expose current layer selection, scope, scenario version and result status to AI.
- Execute clear valid requests; clarify substantive ambiguity.
- Show action summaries rather than requiring users to read internal reasoning.
- Synchronize the panel/map after actions and support undo.
- Recheck stale edits rather than overwriting recent manual changes.
- Never describe incomplete/failed analysis as a successful result.
- Give AI bounded summaries and result IDs; browsers fetch geometry/tiles directly.

### 8.2 Single-agent workflow

The assistant uses atomic shared operations,
workspace identity/revisions, immutable preparation recipes, conflict-aware Undo,
execution acknowledgments and persisted job/run records. Assistant turns run in process;
browser reload reconnection and durable workflow recovery are not implemented. Manual and AI tasks share visible
progress, elapsed time, Keep waiting and Cancel task. Cancellation requests are
distinct from confirmed cancellation; retained outputs and late completion must be
reported accurately. Manual and assistant runs and preparation steps share the Activity panel.

| Stage | Responsibility |
| --- | --- |
| Understand | Identify requests, references and missing parameters |
| Ground | Resolve scenario, catalog, fields, units and available operations |
| Plan | Form concrete changes; clarify ambiguity |
| Execute | Validate in code, then invoke shared services |
| Validate | Check jobs, settings and results; code performs numerical validation |
| Explain | Present changes/results, synchronize UI and offer undo |

Simple color changes or queries do not require a full analysis. Stages are not
separate agents.

## 9. Shared frontend/backend operation contracts

Define operations and structures before URLs. These are requirements, not an
inventory of existing endpoints.

| Group | Required operations/data |
| --- | --- |
| Catalog | Search datasets, versions, fields, categories, units, extents, availability |
| Workspace layers | Add/remove instances, styles, ordering, selection, inspection |
| Uploads | Upload, validate, choose layers/bands, assign CRS, progress, save/remove |
| Scenarios | Read, validate/apply patches, check versions, save, copy, undo |
| Spatial previews | Filtering, buffering, binarization, derived-indicator summaries |
| Jobs | Submit, progress, cancel, results, errors |
| Results | Vector/raster tiles, cell explanations, rankings, comparison, exports |
| AI | Conversation, context, tools, action summaries, UI handoffs |

Validate types, versions and parameters for every mutation. Define idempotency
for operations that must withstand repeated submission.

## 10. Implementation order and acceptance

### Extensible interface and analysis contracts

- Three columns are defaults, with collapsible/resizable panels and drawers/tabs
  on narrow screens; fixed pixel widths must not constrain functionality.
- Store display instances separately from analytical criteria, linked by ID.
  A dataset can have multiple criteria; display ordering never changes formulas
  or analytical execution order.
- Version scenario specifications. Criteria contain source version, source filter,
  method, parameters, indicator threshold, binary rules, invert, mode, weight and
  missing-data policy rather than a fixed buffer/weight-only structure.
- A tool catalog describes method IDs, input types, parameter schemas, units,
  defaults and outputs. Render controls from capabilities, allowing dedicated
  components for complex tools rather than requiring entirely generated UIs.
- Distinguish source thresholds (`voltage > 115`) from indicator thresholds
  (`distance ≤ 5000 m`). Buffers, distances, nearby counts and coverage feed the
  same binarization and aggregation engine.
- Reuse numeric/unit, field, AND/OR, mode, weight and invert controls. Show simple
  settings first and reveal advanced options progressively. Unimplemented tools
  must not appear operational.
- UI and AI share tool contracts/version checks; new methods need no duplicate AI math.
- The frontend may automatically run recorded cell-center Rasterize and reuse its
  outputs before overlay. Threshold/Buffer are never silently applied. Backend
  overlay only combines prepared masks.
- Start with fixed, verifiable stages. Extensibility does not permit arbitrary
  reordering of semantically different operations, arbitrary code or SQL.
- Next phase: distance conditions, nearby-facility counts, coverage, zonal
  statistics and cross-layer AND/OR. Zonal statistics may be query-only;
  clustering and DEM slope derivation follow later. Existing same-layer AND/OR
  remain in version one.
- Express cross-layer combinations as explicit trees referencing criterion IDs,
  retaining grouping and missing-data rules. Inversion affects only its criterion;
  future group inversion needs a separate field and explicit scope.

### Acceptance

Representative acceptance cases:

- Disabling Add/Exclude also removes participation; order/color/opacity never change scores.
- `voltage > 115` excludes equality; `≥ 115` includes it. Filter before buffering.
- Multiple buffers from one layer do not score the same cell repeatedly.
- Excluded buffered cells do not appear as eligible zero-score cells.
- Matching weights 2, 3, 5 sum to 10; missing data do not become zero.
- Invert swaps valid 0/1 only; NoData/outside remain unchanged. Both modes use the result.
- Inverting a buffer does not invert its source attribute filter; colors do not invert math.
- Double inversion restores the original binary surface. UI/AI inversion synchronizes,
  supports undo and marks results outdated.
- New methods reuse scenario storage, weights, invert, explanations and AI contracts.
- Equivalent manual/AI parameters produce equivalent state/results; stale edits cannot overwrite.
- Repair failures, missing CRS, zero matches and empty layers have understandable statuses.
- Saved scenarios reproduce results with recorded data and algorithm versions.

## 11. Details and decisions (not blockers for wireframes)

| Topic | Decision or remaining question |
| --- | --- |
| Initial view | Decided: reopen this browser's scenario; otherwise create defaults from available data |
| Weight range | Decided (overlay-v1): finite values 0–100, decimals allowed; all-zero runs proceed with a warning |
| Exclude only | Decided (overlay-v1): eligibility mask, `scored: false` |
| Combined NoData | Decided (overlay-v1): known exclusions win; otherwise any missing input means insufficient data |
| Raster without threshold | Categories/continuous values need explicit binarization rules |
| Analysis boundary | Decided (overlay-v1): cell center inside the selected Wisconsin state/county/municipality union; drawn areas later |
| Buffer boundary | Decided: exact threshold distance is inside; vectors use GEOS round buffers, rasters cell-center distances |
| Raster processing order | Threshold before/after resampling can differ; define and version the order |
| Ranking ties | Use stable ordering and label ties; do not imply meaningful differences from arbitrary ordering |
| Upload limits | Decide formats, size, temporary retention, saving and removal |
| Export formats | Prioritize essential table/raster/map formats before expansion |
| Distance/coverage | In scope; schedule initial indicators and define boundary semantics |

## 12. Existing foundation and related documents

Docker, PostGIS Raster, automated imports/version registration, FastAPI and the
three-column WisNuSite interface exist. Catalog, preparation, scenario versions,
overlay, cell explanations, history, exports, run comparison and the AI assistant work. Uploads
and drawn areas are not yet implemented.

- [Backend](BACKEND.md): APIs, storage, tools, overlay rules, data issues and tests.
- [Data import](DATA_IMPORT.md): preprocessing, source exceptions and deduplication.
- Original proposal/architecture materials are background; agreed EPSG:3071,
  PostGIS Raster and subsequent feature decisions in this specification take precedence.
