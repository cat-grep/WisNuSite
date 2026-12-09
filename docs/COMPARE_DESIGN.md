# Comparing runs: assistant on the Compare page and the comparison report

Design for run comparison. Status: implemented 2026-11-26 with
the recommended options below; the evaluation round for the assistant's comparison actions is open.
Reference documentation: [Backend](BACKEND.md#comparing-runs) and the
[interface README](../frontend/README.md#comparing-runs).

Two user-facing features share the comparison engine:

- **Comparison engine** (backend): compares two stored runs cell by cell and returns every number
  both features show.
- **Assistant on the Compare page**: "compare runs 113 and 114", "where do they differ?", "why did
  Dane County lose eligible land?".
- **Comparison report**: an exportable document with the two runs' settings side by side, their
  maps, a difference map, differences by county and municipality, and summary statistics.

The rule from the rest of the application holds: every number in a chat answer or in the report
comes from the engine, never from the model, so the chat and the report always agree.

## Baseline before implementation

The following table records the starting point, not current availability. Difference maps,
the Differences panel, comparison reports/downloads and the assistant on Compare are now
implemented; the frontend/backend guides describe current behavior.

| Piece | Today |
| --- | --- |
| Compare page | Pick two runs from Run history; side-by-side or swipe maps at one shared extent; click a cell for both runs' verdicts and every input's points; a settings list per run |
| Print comparison | Maps A and B, legend, a summary table (eligible / excluded / no data per run) and an inputs table with A and B settings |
| Per-run exports | Result GeoTIFF, summary CSV, results by county or municipality (`exports.by_area`) |
| Assistant | Works on the Map page only; the chat panel sits inside the Map page and is hidden on Compare |

The design below addressed the baseline gap: which cells changed, by how much, where and why.

## Things the design has to handle

Observed in the current runs:

- **Different analysis areas.** Runs 34 and 35 cover one county (717,968 cells), the others the whole
  state (14.5 million). Cells are compared only where both runs have an analysis area; cells in
  only one are counted separately, never as a change.
- **Different maximum scores.** Run 113 can score at most 1, run 114 at most 3 and run 69 at most 8.
  A raw score difference between them means nothing. Eligibility (eligible / excluded / no data)
  is always comparable; scores are compared directly only when both runs have the same maximum,
  otherwise as a share of each run's maximum, labelled as such.
- **Repeated names.** Four runs are named "UserTesting1". Runs are identified by number ("Run 69"),
  with the name as a label.
- **Same layer, different data.** Each run records each input's `version_id`. A layer re-imported
  between runs has the same name but different data; the comparison says so instead of reporting
  "same input".
- **Size.** 72 counties fit on a page; 1,913 municipalities do not. The report prints the
  municipalities that changed most and the CSV carries all of them.

## 1. Comparison engine

New module `backend/app/comparison.py`. Both runs share the EPSG:3071 100 m grid, so the
comparison is exact per cell and needs no resampling. Runs are immutable, so a comparison is
cached by its pair of run IDs and never goes stale.

### Cell classes

Each cell where at least one run has an analysis area gets one class:

| Class | A | B | Map color (Okabe-Ito, matching the map) |
| --- | --- | --- | --- |
| Newly eligible | excluded or no data | eligible | blue `#0072B2` |
| Newly excluded | eligible | excluded | vermillion `#D55E00` |
| Higher score | eligible | eligible, higher | light blue `#9ecae1` |
| Lower score | eligible | eligible, lower | light orange `#fdbe85` |
| Same score | eligible | eligible, equal | light grey `#e5e5e5` |
| Excluded in both | excluded | excluded | dark grey `#525252` |
| Data changed | no data in one run only | | hatched grey, as "no data" today |
| Only in A / only in B | outside B / outside A | | outline only |

When the maximum scores differ, "higher" and "lower" compare shares of the maximum.

### What it returns

- **Settings difference**: analysis area; each input matched by layer and mode, marked as added,
  removed, weight changed, inverted, data version changed, or unchanged; algorithm version.
- **Summary statistics**: per run and the change, the eligible, excluded and no-data area (mi²
  and % of the shared area), the mean and highest score, and the score distribution; plus
  the class totals above.
- **Transition table**: eligible / excluded / no data in A against the same in B (3 × 3 cells).
- **By area** (county or municipality): eligible mi² in A and in B, the change, newly eligible
  and newly excluded mi², and the mean score in A and B. It reuses `exports.zones`, so the
  totals equal the per-run area tables.
- **Attribution** ("why"): computed from the inputs each run recorded, so it is exact, not a
  guess:
  - *Newly excluded cells*: for each Exclude input of B, how many of them it covers, and whether
    that input is new, inverted or changed data relative to A.
  - *Newly eligible cells*: the same for the Exclude inputs of A that B no longer applies.
  - *Score changes*: a score is the sum of weight × input value, so each Add input's share of the
    change is `w_B·e_B − w_A·e_A`, summed over the cells. The shares add up to the total change.
  - Restricted to one county or municipality on request ("why did Dane County change?").

### API

| Endpoint | Returns |
| --- | --- |
| `GET /api/comparisons?a=&b=` | Settings difference, summary statistics, transition table, attribution |
| `GET /api/comparisons/areas?a=&b=&kind=county` | The by-area table (also `kind=municipality`) |
| `GET /api/comparisons/explain?a=&b=&kind=&geoid=` | Attribution within one area |
| `GET /api/comparisons/render.png?a=&b=&bbox=&width=&height=` | The difference map image |
| `GET /api/comparisons/areas.csv?...`, `summary.csv`, `difference.tif` | Downloads |

Time: one statewide pair is a few array operations on 14.5 million cells, expected at about 1–3 s the
first time, then cached (to confirm with `benchmark_overlay.py` extended to pairs).

## 2. Compare page

- **Difference** becomes a third view next to *Side by side* and *Swipe*: one map in the cell
  classes above, with a legend that has the area of each class.
- **A Differences panel** under the maps: the summary statistics, the settings difference with
  changed rows highlighted, and the by-county table sorted by the change in eligible area. A row
  click zooms both maps, as the results-by-area table does today.
- **Clicking a cell** keeps today's popup (both verdicts and each input's points) and adds the
  cell's class.
- **The assistant panel moves out of the Map page into the page shell**, so it stays open on both
  tabs with one conversation, as the cell popup already does across modes.

## 3. Comparison report

### Format

**Recommended: the existing print preview, extended (PDF through the browser), plus the data
downloads.** It already embeds the map images, sets the paper size and keeps the document frozen
while the dialog is open; it adds no dependency to the backend. The cost is that the user saves
the PDF from the print dialog, as for the map print. A server-made PDF file (WeasyPrint or
ReportLab inside the GDAL image) would give a one-click file but add fonts and a rendering stack
to pin, test and hand over.

Download menu on the Compare page: **Comparison report (print / PDF)**, **Differences by county
(CSV)**, **Differences by municipality (CSV)**, **Comparison summary (CSV)**, **Difference raster
(GeoTIFF)**.

### Layout (US Letter or A4, landscape by default)

The numbers in this sketch are illustrative, not from real runs.

```
Page 1 — Overview
┌──────────────────────────────────────────────────────────────────────────────┐
│ Title (editable)                                    WisNuSite · prepared date│
│ A: Run 113 · Scenario 1 (v5, Wisconsin, 2026-11-18)                          │
│ B: Run 114 · Scenario2  (v3, Wisconsin, 2026-11-18)                          │
│                                                                              │
│ Key findings (generated from the numbers, no model text)                     │
│ • Eligible area: 38,620 mi² in A, 37,224 mi² in B (−1,396 mi², −3.6 pts)    │
│ • Newly excluded 1,584 mi², mostly where B adds "Wetlands" (1,498 mi²)       │
│ • Largest loss: Marathon County −159 mi²; largest gain: Dane County +37 mi²  │
│                                                                              │
│ ┌────── A ──────┐ ┌────── B ──────┐ ┌──── Difference ─────┐                  │
│ │               │ │               │ │                     │                  │
│ │   result map  │ │   result map  │ │  cell classes map   │                  │
│ └───────────────┘ └───────────────┘ └─────────────────────┘                  │
│ scale bar · north arrow · one legend for A/B, one for the difference         │
└──────────────────────────────────────────────────────────────────────────────┘
Page 2 — Settings and statistics
  Settings side by side: analysis area; inputs (A | B | change), changed rows marked;
  data versions; algorithm.
  Summary statistics: A | B | change for eligible, excluded, no data, mean and highest score.
  Transition table 3 × 3, and the score distribution of A and B as paired bars.
Page 3 — Differences by area
  County choropleth of the change in eligible area (diverging, centred on 0) beside the
  county table: all 72 rows, sorted by change.
  Municipalities: the 20 largest losses and the 20 largest gains; all 1,913 are in the CSV.
Page 4 — Why the results differ, and method
  Attribution tables (newly excluded, newly eligible, score change by input).
  Method and caveats: shared-area rule, cell-center counting, score comparison rule, raster
  codes, run and scenario IDs, data versions, "preliminary screening" disclaimer.
```

All numbers are areas in square miles (a cell is 0.003861 mi²) with the share of the shared analysis area, as
in the per-run exports. Findings sentences are templates filled from the engine, the same way the
assistant's explanations are written today.

## 4. Assistant on the Compare page

### What a user can ask

| Request | Action | Changes anything? |
| --- | --- | --- |
| "Compare runs 113 and 114", "compare the last two runs" | `select_runs` | Selection only (no approval; the browser confirms it is shown) |
| "How do they differ?", "summarize the comparison" | `compare_runs` (overview) | No |
| "Which counties lost the most eligible land?" | `compare_runs` (areas, county, losses) | No |
| "What settings changed?" | `compare_runs` (inputs) | No |
| "Why did Dane County change?", "why are they different?" | `explain_difference` (optional area) | No |
| "Show the difference map", "swipe", "zoom to Dane County" | `set_compare_view` | View only |
| "Export the comparison report" | `open_comparison_report` | Opens the print preview; the user prints |

### How it works

- **Same six-stage controller, new context.** On the Compare page the interpreter gets the page
  name, the visible runs (number, name, scenario version, date, analysis area; newest 30) and the
  selected pair, instead of the map layers.
- **Run references** are run numbers, exact names, or the words `latest` and `previous`, which
  grounding resolves by date. A name shared by several runs ("UserTesting1") gets a clarification
  listing them, as layer names do now.
- **Answers are read-only**, like `describe_layer` and `find_layers`: no plan review, no writes,
  and the answer is built from the engine's numbers. Selecting runs and changing the view are
  host callbacks the browser acknowledges, like showing a run on the map today.
- **Map edits stay on the Map page.** A request such as "add slope" on the Compare page gets
  "Open the Map tab to change layers", so nothing changes off-screen.
- **No pair selected**: a comparison question asks which runs, listing the latest ones.

### Contract and evaluation

The new actions make intent contract version 4, so a new evaluation round is needed: about 12
development cases (run references, area rankings, why questions, view and report requests, the
"UserTesting1" ambiguity, a map edit asked on the Compare page) and 3 held-out cases, scored as
before. Because the answers are read-only, a case passes only if every number in the answer
equals the engine's, which the harness can check exactly.

## Implementation sequence and remaining evaluation

1. **Engine and API**, with tests on small synthetic grids (each class, different analysis
   areas, different maxima, changed data versions, attribution adding up). Checked against two
   real runs.
2. **Compare page**: Difference view and Differences panel. Useful without the assistant.
3. **Report and downloads**, built from the same engine output.
4. **Assistant**: shared chat panel, contract v4, new cases, offline then one live batch.

Implementation is complete. A new live evaluation of comparison intents remains pending;
the historical estimate of 30–40K tokens is not authorization or a current spending allowance.

## Adopted design decisions

| Question | Recommendation |
| --- | --- |
| Report as browser print (PDF) or a server-made PDF file? | Browser print, plus CSV and GeoTIFF downloads |
| Compare scores when the maximum differs? | As a share of each run's maximum, labelled; eligibility always |
| Municipalities in the printed report | 20 largest losses and gains; all in the CSV |
| May the assistant change the map from the Compare page? | No; it points to the Map tab |
| Compare more than two runs? | Not now; two runs keeps the difference map and attribution exact |
