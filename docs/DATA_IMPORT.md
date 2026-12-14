# Automated validation and database import

## CSV batch import (primary entry point)

Maintain `config/import-common.json` and the dataset dictionary
`config/DataDictionary_Import.csv` (56 source-inventory rows; research files are acquired
separately); separate per-layer JSON files are no longer required. Compose mounts
`config/` read-only at `/config`. Shared settings specify EPSG:3071, 100 m resolution, the
reference grid, nearest-neighbor resampling, binary rasterization and missing-NoData policy.

Check [Dataset rights](DATA_RIGHTS.md) and [the review register](../config/data_license_review.csv)
before distributing inputs or derived outputs. Importing a source does not verify its license.
The shared dictionary is a research inventory, not an automatic downloader or cleared demo list.

```powershell
docker compose --profile tools run --rm gis python3 /scripts/import_all.py --check
docker compose --profile tools run --rm gis python3 /scripts/import_all.py --load
```

### Importing your own datasets

Create a UTF-8 file such as `config/MyDatasets.local.csv` using this template. One row is one
dataset; names and links below are placeholders. Local CSV files are ignored by Git:

```csv
Dataset Name,Data Source (URL),Vector File Path,Raster File Path,Publisher
Example hospitals,https://example.org/hospitals,my_hospitals.geojson,,Example State Agency
Example protected areas,https://example.org/protected-areas,protected_areas.shp,protected_areas.tif,Example Federal Agency
Example population density,https://example.org/population,,population_density.tif,Example Research Lab
```

| Column | Meaning |
| --- | --- |
| `Dataset Name` | Name shown in the catalog; must be unique. The dataset ID is derived from it, so renaming creates a new dataset |
| `Data Source (URL)` | Where the data came from; shown on the Information card |
| `Vector File Path` | Features (GeoJSON, Shapefile, GeoPackage, …); leave empty for a raster-only dataset |
| `Raster File Path` | A supplied raster (GeoTIFF); leave empty for a vector-only dataset |
| `Publisher` | Organization that published the data |
| `Dataset ID` | Optional. Keeps a renamed dataset's existing ID (for example `d_major_roads_beeadc`), so saved scenarios and prepared layers still find it. Leave empty for new datasets |

To replace a dataset's data, point its row at the new file and load it again. The import creates
a new version; when the API next starts, the catalog moves the dataset to its newest version
(new tables, name, publisher and source). The old tables stay, so stored runs are unchanged.
Prepared layers made from the old version keep the old data, and their Information card says
the source was re-imported: prepare them again, or delete them.

Put the files anywhere under `data/` and write only the file name (a folder or an old drive
path is ignored; the name must match exactly one file). Save the CSV as UTF-8 under `config/`,
then check and load it:

```powershell
docker compose --profile tools run --rm gis python3 /scripts/import_all.py --check --dictionary /config/MyDatasets.local.csv
docker compose --profile tools run --rm gis python3 /scripts/import_all.py --load --dictionary /config/MyDatasets.local.csv
```

Every input must carry a CRS; rasters without NoData follow `nodata_when_missing`. Add a row to
`config/catalog/layer_metadata.csv` to document the new dataset ([below](#dataset-documentation)).

`--check` (the default) inventories paths, Shapefile sidecars and basic raster
metadata only; it does not certify all geometry, CRS, preprocessing or database
checks. `--load` processes and imports layers. Dataset Name must be unique; source
URL, Publisher and original paths are retained in reports; keep reports private until reviewed.
Historical drive paths
resolve by filename recursively under `data/`, excluding `processed/`. Missing or
ambiguous files are errors; another extension is not guessed. Only empty fields
mean an absent source. Files outside the CSV are not imported; the sample supplies
the grid definition only.

Failures are recorded per layer and processing continues; any failure gives a
nonzero final exit code. Batch summaries are in
`data/processed/batches/<batch_id>.json`, with detailed per-layer reports. Use
`--only Hospitals` to select an exact Dataset Name.

Successful imports register a fingerprint in `imports.dataset_registry`, covering
source files and sidecars, effective settings, the CSV row, reference grid,
processing contract and GDAL version. Records and tables commit together.
Identical inputs with existing tables return `skipped_unchanged`, independent of
the local ledger. Minor code edits do not reimport everything; shared algorithm
changes affecting results must increment `processing_contract`. Changed inputs
create versions rather than overwrite tables. Early individual imports are absent
from the ledger, so their first batch import creates a new version.

Retain the legacy `data/processed/batches/imported.json` during migration. The first
upgrade recalculates fingerprints using the old algorithm and registers matching
entries with existing tables without reinsertion. Only one batch can run, enforced
by local and database advisory locks. After forced termination, confirm no batch
is running before removing a stale `.running`. Previous versions and manually
imported tables are not automatically removed.

## Confirmed source exceptions

Shared `overrides` identify exceptions by CSV Dataset Name:

- **Open Water, NRC population-density screen:** the owner
  confirmed EPSG:3071. `raster_source_crs` supplies GDAL Warp's srcSRS, overriding
  incomplete LOCAL_CS. Originals remain unchanged; reports retain original and
  explicitly assigned source CRS values.
- **Wetlands and Wetlands (LiDAR based Polygon Layer):** polygons collapsing to
  points/lines during repair are saved in `quarantine.gpkg`, with FIDs and excluded
  counts. Only remaining valid polygons are imported/rasterized. This policy is
  limited to these two layers, not all abnormal geometries.
- **`empty_vector: skip`:** zero-feature sources return `skipped_empty`, without
  tables or all-zero rasters. Empty data do not establish absence of facilities.

Nearest-neighbor preserves categories/sample values, not inferred population totals,
area weighting or coverage fractions. Sources lacking declared NoData retain all
values including zero, convert to Float64, and use NaN for output gaps. Existing
values are never guessed to mean missing data. This increases storage; 64-bit
integer types that cannot be safely converted are unsupported.

Verification on 2026-09-21: batch `afe21eedd4ee` processed 62 items: 5 imported,
56 unchanged, one empty, zero failures. Earlier imports were registered. Each
Wetlands dataset retained 106,839 features and quarantined four collapsed geometries.
A total of 18 tests passed.

Individual-layer configuration below remains for debugging and existing workflows.
It supports a vector plus single-band raster, raster-only input, and vector-only
input with automatic rasterization. For batch troubleshooting, prefer `--only` with the exact
dictionary name. For a standalone import, save the following example as
`config/import-layer.local.json`; these source-specific rules do not apply to the entire dictionary:

```json
{
  "dataset_id": "national_parks",
  "vector": "fedlanp010g_EPSG3071_ClipWI.geojson",
  "raster": "fedlanp010g_EPSG3071_ClipWI.tif",
  "target_srid": 3071,
  "resolution": 100,
  "reference_raster": "WI_AP1000_20mi_EPSG3071.tif",
  "resampling": "near",
  "raster_semantics": "Categorical source raster; preserve source NoData=0. Not a coverage fraction.",
  "expected_source_nodata": 0
}
```

Acquire the source files and reference raster separately. This research-import example does not
grant permission to redistribute National Parks data. The owner confirmed that the actual source
was internally provided between agencies and cannot be published; it and all derivatives remain
excluded from the public package. No public acquisition URL is provided for this source.

## Single-source modes

- Raster only: omit `vector`; retain `raster`, `resampling`,
  `expected_source_nodata` and the reference grid. Only a raster table is created.
- Vector only: omit `raster`; require `reference_raster`. Repair/reproject vectors,
  generate a binary presence raster, and import both. Resampling and
  expected_source_nodata settings are unnecessary.
- Both: use the supplied raster rather than burning the vector again.
- Missing configured sources remain errors; a missing raster never silently
  switches processing into vector-only mode.

Vector-only defaults burn features as 1, valid background as 0, reserving 255 for
NoData. Zero means only no feature was burned from this source; it does not prove
statewide completeness. The sample's valid-data mask is not applied.
`rasterize: {"all_touched": false}` uses GDAL's default polygon cell-center and
line-drawing rules; points burn their containing cell. True burns all touched cells
and may expand boundary effects. Small polygons may burn no cells under the default.
This is not fractional coverage, distance or an exclusion buffer. Overlaps stay 1
rather than accumulating counts. Attribute-based burning is not provided.

Hospital point-layer example using the batch dictionary (checks only; add `--load` after review):

```powershell
docker compose --profile tools run --rm gis python3 /scripts/import_all.py --check --only Hospitals
```

## Validate and prepare first

```powershell
docker compose --profile tools run --rm gis python3 /scripts/import_layer.py /config/import-layer.local.json
```

Sources are read-only under `/source`. Each run creates `vector.gpkg`, `raster.tif`
and `report.json` in `data/processed/national_parks/<run_id>/`. These are import
intermediates, not an external COG metric store.

The pipeline checks CRS, geometry, counts, pixels and NoData; transforms to
EPSG:3071; applies MakeValid; normalizes multi-geometries; and resamples to 100 m.
The national-parks reference is `WI_AP1000_20mi_EPSG3071.tif`: outputs must match
its CRS, all six transform parameters, 6235 columns × 6358 rows and rectangular
extent. Its upper-left origin is (236805.835506834, 806700.919598249); do not round
with `-tap`. Only the grid is reused, not pixel values, NoData=32767 or the valid
mask. Source NoData is preserved. Output outside source coverage is NoData; sources
outside reference coverage are clipped. Tests without reference_raster use a
source-extent grid with an origin at a multiple of 100 m. Missing CRS, required
Shapefile sidecars, unrepairable geometry or unexpected NoData stop processing.

National-parks raster processing preserves categories with nearest-neighbor and
retains NoData=0. Zero cannot therefore be interpreted as unprotected land, nor the
raster as fractional coverage. The backend classifies rasters containing only 1
with missing values representing absence as `presence`; rasterize their vectors
before overlay (see [Backend](BACKEND.md)). Assess resampling separately for
continuous data, population totals and coverage fractions rather than guessing
from filenames or pixel types. MakeValid is followed by validity, empty geometry,
type and count checks. AREA/PERIMETER attributes are not automatically recalculated.

## Import after validation

Confirm `db` is healthy:

```powershell
docker compose --profile tools run --rm gis python3 /scripts/import_layer.py /config/import-layer.local.json --load
```

The command repeats checks/preprocessing and imports vectors through GDAL's
PostgreSQL driver. Raster tiles up to 256 × 256 pixels are stored with
ST_FromGDALRaster as in-db pixels, without `which`, `raster2pgsql` or out-db files.

Each run creates `imports.national_parks_<run_id>_vector` and `_raster` tables,
without overwriting or appending to old tables. Repeating individual imports
creates independent versions and consumes more space. Publication is transactional
and rolls back on failure; vectors enter separate staging tables first. Forced
termination may leave staging tables/intermediates. This individual workflow has
no automatic cleanup or catalog registration. Reports include source hashes,
GDAL/code versions, before/after metadata and imported table names.

## Dataset documentation

`config/catalog/layer_metadata.csv` documents each imported dataset for the Information card,
the catalog list and the assistant. Each row is keyed by `layer_id` (the dataset ID shown on the
card). The columns are `publisher`, `source_product`, `source_url`, `data_year`, `description`,
`preprocessing` (steps applied before import), `limitations` and `reference` (a public citation, for example
an NRC regulatory guide). `dataset_name` is for people editing the file and is not loaded.
Empty cells mean "not documented".

The file is the source of truth. The API loads it into `app.layer_metadata` at startup and again
on the next request after the file changes, so no restart is needed. A curated `publisher` or
`source_url` replaces the import-time copy in the catalog, and a prepared layer shows its
origin dataset's documentation. If the file cannot be read (it is not UTF-8, or a column is
missing), the previous rows are kept and the API log says why. In Excel, save it as
"CSV UTF-8".

`python scripts/suggest_data_years.py` proposes a `data_year` for rows that have none, from the
FGDC dates in a local `<file>.xml` metadata sidecar, the public ArcGIS Online item API (last
update of the item in the source URL) or a year in the file name. It writes
`data/processed/data_year_suggestions.csv` with the evidence for each suggestion and never edits
the metadata file: an item's last update can be later than the copy that was imported, so
review each value before copying it. DataLumos, EPA and other sources without an API need the
year from their pages. `--offline` skips the network.

Re-importing a dataset does not touch its row or the user notes on the layer
(`app.layer_notes`). Deleting a prepared layer deletes its note.

## Tests

```powershell
docker compose run --rm gis sh -c "cd /scripts && python3 -m unittest test_import_layer test_import_all"
```

`test_import_all.py` covers the batch importer (dictionary rows, file matching, fingerprints);
`test_import_layer.py` covers single-layer preparation. 19 tests passed on 2026-11-29 (one
database test runs only with `RUN_IMPORT_DB_TESTS=1`).

Synthetic tests cover CRS transformation, self-intersecting polygon repair,
category preservation, missing CRS and unexpected NoData. Record real-data and
database-import verification separately.

On 2026-09-19, three synthetic tests passed and national-parks import completed:
run `75b77945ee64`, 108 vector features, 440 raster tiles. Report:
`data/processed/national_parks/75b77945ee64/report.json`. This old version uses an
origin rounded to hundreds and differs from the later reference grid. Do not
combine it cell-by-cell with newer versions. Reprocess/reimport; old tables remain.

After reference-grid integration, four tests passed. Run `7905fc1d654f` imported
108 features and 625 raster tiles matching the sample grid. Report:
`data/processed/national_parks/7905fc1d654f/report.json`.

## Administrative reference boundaries

The map canvas uses PostGIS state and Wisconsin county boundaries. Reference layers
are separate from the overlay inputs and are not automatically used as analysis masks.

### Sources

Place these supplied files under `data/admin-boundaries/`:

- `cb_2025_us_state_500k_EPSG3071.geojson`: 56 records, 49 non-null geometries.
- `WI_CensusCBF_Counties_2023_EPSG3071.geojson`: 72 county records and geometries.
- `ne_10m_admin_0_countries_lakes.zip`: Natural Earth 1:10m Admin 0 Countries with
  lakes cut out (v5.1.2, public domain), downloaded unchanged from
  <https://naciscdn.org/naturalearth/10m/cultural/ne_10m_admin_0_countries_lakes.zip>.
  The lakes edition keeps the Great Lakes as water rather than inside Canada.
- `WI_Municipalboundaries_Fall_2025.geojson`: 1,913 Wisconsin cities (219), towns
  (1,242) and villages (452), EPSG:3071. Only GEOID, name, type (CTV) and county are
  imported as `admin.municipalities`; the source `CONTACT` column holds staff e-mail
  addresses and is deliberately left out. Used for the reference map and for choosing
  the analysis area.

The source state file has null geometries for Alaska, Hawaii, Puerto Rico, US Virgin
Islands, Guam, Northern Mariana Islands, and American Samoa. These attribute records
are retained and the missing geometry GEOIDs are recorded in the import registry.
No missing boundary is synthesized. The two files represent different source years;
they are reference cartography, not a reconciled statewide analysis mask.

### Import and start

```powershell
docker compose up -d --wait db
docker compose run --rm gis python /scripts/import_boundaries.py
docker compose run --rm gis python /scripts/import_countries.py
docker compose run --rm gis python /scripts/import_municipalities.py
docker compose up -d --build --wait api frontend
```

The importer reads the source CRS, transforms to EPSG:3071, repairs geometry, checks
counts, polygon types, validity, unique GEOIDs, and expected null geometries. Sources
are preserved. Content fingerprints identify versioned vector-only tables in
`imports`; repeat imports reuse the tables. `imports.dataset_registry` contains the
`admin_states` and `admin_counties` entries. Stable views expose the selected versions.

Countries are display context only. EPSG:3071 is a Wisconsin Transverse Mercator, so
`import_countries.py` reads the zip in place, clips a North American extract
(lon −130…−55, lat 14…62; 36 countries and territories), repairs geometry and
transforms it to EPSG:3071 as `admin.countries` (`geoid` = `ADM0_A3`), registered
as `admin_countries`. GDAL may warn that several coordinate operations were used
(NAD83(HARN) grid inside its coverage, ballpark outside); the difference is about
a metre and irrelevant at display scale.

```sql
SELECT count(*) AS records, count(geom) AS geometries FROM admin.states;
SELECT count(*) AS records, count(geom) AS geometries FROM admin.counties;
SELECT count(*) FROM admin.countries;
```


Reference geometry rendering, labels and navigation are documented in
[Frontend](../frontend/README.md). Data remain outside Git; obtain inputs separately
and verify redistribution permission.
