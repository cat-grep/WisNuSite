# Install the reviewed public dataset package

The public install uses its own Docker project, database volume and localhost port **8088**.
It does not mount the research `data/` directory or configure AI provider keys. A package is
an explicit subset of the research catalog, not a complete research-database backup.

## Current contents and review

Version **v3**, generated from the owner's 2026-12-14 decisions against all **55 actual source
layers** and four reference boundaries. The owner marked 47 inventory rows include and 9 exclude;
one include is an inventory-only duplicate, so v3 selects **46 actual sources plus 3 boundaries**.
The [release policy](../config/public_data_policy.json) is authoritative for dataset IDs,
version fingerprints, table names, attribute allowlists, evidence and omissions. The older
[consolidated review](../config/data_license_review.csv) records the owner's decisions and
historical findings; the frozen policy, not the editable CSV alone, controls export.

| Included source | Rights evidence | Representation |
| --- | --- | --- |
| Primary and Secondary Roads | U.S. Census Bureau, [2026 technical documentation, chapter 1](https://www2.census.gov/geo/pdfs/maps-data/data/tiger/tgrshp2026/TGRSHP2026_TechDoc_Ch1.pdf) | Selected identifying attributes, geometry and imported analysis raster |
| Rails | Same Census 2026 terms | Selected identifying attributes, geometry and imported analysis raster |
| Tribal Lands | Census [2025 technical documentation, sections 1.1–1.2](https://www2.census.gov/geo/pdfs/maps-data/data/tiger/tgrshp2025/TGRSHP2025_TechDoc.pdf) | Geographic entity attributes, geometry and imported analysis raster |
| Wetlands | [MRLC public-domain NLCD statement](https://www.mrlc.gov/about) and [Annual NLCD product identity](https://www.mrlc.gov/data/project/annual-nlcd) | Imported wetlands-class raster derivative of Annual NLCD Land Cover 2024 |
| 42 additional owner-selected sources | Explicit `include` decisions, now maintained in `config/data_license_review.csv`; exact license URLs and review dates were left blank | Source geometry and imported rasters with a frozen attribute allowlist; contact/editor/path/free-text fields listed by the policy are omitted |

State and Wisconsin county reference boundaries are Census derivatives; neighboring-country
context is Natural Earth, whose [terms cover all versions as public domain](https://www.naturalearthdata.com/about/terms-of-use/).
TIGER/Line® is a registered trademark of the U.S. Census Bureau. Geographic boundaries are for
statistical use and are not legal land descriptions. Census attribution and trademark notices
also accompany the data package. The owner-selected sources have `license: null` and an explicit
owner-review basis; no unknown license has been filled in as CC BY, CC0 or public domain.
Their inclusion reflects the owner's decision, not independent publisher-license clearance.
These data are not relicensed under the project's MIT license. The archive is a local candidate;
publishing it is a separate action. Unresolved source-identity notes from the review are retained.

**Omitted by owner decision:** National Parks (owner-confirmed internal agency data; redistribution
prohibited and source URLs withheld); Other Parks (TomTom); Wild and Scenic Rivers;
Wildlife Refuges; Inventoried Roadless Areas; Heritage Sites; both Cooling Water sources; and
Ports. In particular the HydroLAKES subset included in v1 is now excluded. Municipal boundaries
remain omitted because they were not approved in this review. `HIFLD OPEN Flood Hazard Zones`
has no distinct source in the current database and is recorded as an inventory-only include,
not silently duplicated from Floodplain. LandScan-derived population sources are included by
owner decision with their missing license evidence disclosed in the policy and attribution file.

No cultural-resource record may have a `restrict_` value other than `Unrestricted`: the exporter
checks this before writing any payload and refuses the package if the source no longer meets it.
Editor names, telephone/contact fields, local `path` fields and selected free-text fields are
not exported; `excluded_columns` records the exact omissions for each source.

Municipality selection and municipality-based results are unavailable in this package. An empty
municipal reference table preserves API compatibility; no substitute municipality geometry is
invented. State/county selection works. The 61 user-prepared layers, research scenarios, runs,
notes, workspace drafts, usage ledgers and old import versions are not part of the package.

## User installation

Requirements: Git (or an extracted source ZIP), Docker Desktop with Linux containers on Windows
or macOS, or Docker Engine with Compose v2 on Linux. Use an amd64 machine; ARM/emulation has
not been verified. Start with 8 GB available to Docker and sufficient free disk space for images,
the database and analysis results. You do not need host Python, PostgreSQL, Node or any AI key.

**Release status:** a local candidate is built and tested by the maintainer; no GitHub data asset
has been published by this change. Once available, download code and data from the same release.
Until then, a maintainer can produce the candidate using the export instructions below, or users
can use the [existing research-input workflow](DATA_IMPORT.md).

1. Download the source and the maintainer's `wisnusite-public-data-v3.tar.gz` asset from that
   release. Check its published SHA-256 before extraction. Only use trusted maintainer packages;
   hashes detect corruption, not publisher identity. Do not restore arbitrary SQL dumps.
2. Open a terminal in the project root. Copy `.env.example` to `.env` if no `.env` exists:

   ```sh
   cp .env.example .env
   ```

   PowerShell: `Copy-Item .env.example .env`. Edit `.env` and set `POSTGRES_PASSWORD` to your own
   long random alphanumeric password. Never overwrite an existing `.env` or share it.
3. Put the downloaded archive in the project root, create the destination and extract:

   ```sh
   mkdir -p data/processed/public-release
   tar -xzf wisnusite-public-data-v3.tar.gz -C data/processed/public-release
   ```

   PowerShell directory command: `New-Item -ItemType Directory -Force data/processed/public-release`.
   The extracted folder must contain `v3/manifest.json`, `v3/ATTRIBUTION.md`, `v3/SHA256SUMS`
   and the compressed table files. The v3 folder also contains its frozen `policy.json`.
   Do not edit or mix files between releases. Its policy can be selected explicitly using
   `--policy /package/v3/policy.json`, but only use policies from a trusted maintainer source.
4. Validate and restore into the isolated empty database. The first command verifies all file
   hashes and the checked-in policy. The second refuses any database with existing user tables:

   ```sh
   docker compose -p wisnusite-public -f compose.public.yaml config --quiet
   docker compose -p wisnusite-public -f compose.public.yaml run --build --rm data python /release/public_data.py verify
   docker compose -p wisnusite-public -f compose.public.yaml run --rm data python /release/public_data.py restore
   docker compose -p wisnusite-public -f compose.public.yaml up -d --build --wait api frontend
   ```

5. Open **http://localhost:8088**. The source catalog should contain **46** layers. Startup registers
   the sources and computes their statistics; wait for that catalog sync before opening Add.
   Port 8088 can be changed using `PUBLIC_FRONTEND_PORT` in `.env`.

## First analysis

On Map, use Add to select Wetlands. It is a processed land-cover mask, not a comprehensive
wetland delineation. Set it to Exclude, select Dane County as the analysis area, and Run overlay.
Inspect a cell, then export the stored run's GeoTIFF or county summary. Try adding Rails as a
Reference layer, prepare a buffer with an explicit distance and run a second scenario to compare.
Criteria here demonstrate software operation; they are not nuclear licensing requirements.

The selected layers are not the complete 55-layer research analysis. A package user's result must
state its actual inputs and cannot be described as reproducing the full research database.

## Stop, restart, backup and update

```sh
docker compose -p wisnusite-public -f compose.public.yaml stop
docker compose -p wisnusite-public -f compose.public.yaml up -d --wait api frontend
```

Stopping keeps the database. `down` also preserves the named volume; **adding `-v` deletes that
project's database permanently**, including user-created runs. No deletion is needed for normal
use. Before updating code, back up the public database using `pg_dump` from this project (not
the research project), and treat that backup as private if it includes user work. Do not restore
a newer source package over an occupied database: create a new project name and a different
`PUBLIC_FRONTEND_PORT`, then validate it before deciding what old installation to retain.

This is a local installation. Public Internet hosting still needs authentication, HTTPS,
restricted database credentials and workload limits. The public Compose file binds only to
loopback and does not enable paid AI or address-search services.

## Maintainer export and previous versions

Apply a completed owner review explicitly before export. Preserve the old policy and supply a
fresh read-only source inventory; the application script refuses missing decisions or a changed
source list. It records the review CSV hash and retains blank evidence fields as unknown:

```sh
node scripts/apply_public_data_review.cjs config/public_data_policy.json data/processed/owner-source-inventory.json config/data_license_review.csv data/processed/public_data_policy.next.json YYYY-MM-DD
```

Use the actual review date and a new output path. Review the generated policy before adopting it
for a new package version; never overwrite the frozen v3 policy merely to tidy configuration.
The inventory JSON is a maintainer-generated read-only database snapshot, not a file supplied
by a fresh clone. The example does not regenerate the already validated v3 archive.

The register has been consolidated and the owner confirmed that National Parks data are internal
agency-to-agency material that cannot be redistributed. Version v3 removes that source's URLs and
records the corrected register hash. Its 91 data payload tables are byte-for-byte identical to v2:
National Parks was already excluded. Older policies and candidates are retained only in ignored
local storage and must not be uploaded, because their metadata predates this URL redaction.
See [configuration files](../config/README.md).

Review and commit the policy/tool/code together before publishing a release. A changed approved
version or attribute schema stops export until reviewed. Unknown source IDs also stop export;
they are never silently added. To produce a **new** candidate from the running research stack:

```sh
docker compose run --rm --no-deps -v ./scripts:/release:ro -v ./config/public_data_policy.json:/policy.json:ro api python /release/public_data.py audit
docker compose run --rm --no-deps --user 0 -v ./scripts:/release:ro -v ./config/public_data_policy.json:/policy.json:ro -v ./data/processed/public-release:/package api python /release/public_data.py export --package /package/v3
```

The output folder must not already exist. Preserve a prior candidate and choose another folder
with `--package /package/<new-name>` when regenerating; pass that same path to verify and restore.
The exporter uses a repeatable-read, read-only source transaction. It creates individual CSV/gzip
tables from selected fields, with PostGIS geometry/raster values, checksums and attribution. It
does not serialize arbitrary SQL, raw import reports, credentials, local paths or application rows.
Raster bands are serialized inline so no out-of-database file paths are carried along.

Restore is one transaction into a database containing only extensions: table and field definitions
come from the trusted policy, rather than package-supplied SQL. It checks file allowlists, policy
hash, checksums and row counts; a failure rolls back its changes. Keep the API stopped during
restore. Do not use the private `handoff_export.sh` output as a public release.

After the isolated verification described above, archive only the reviewed folder:

```sh
tar -czf data/processed/public-release/wisnusite-public-data-v3.tar.gz -C data/processed/public-release v3
```

Publish the archive checksum and matching code revision with the release. Each GitHub release
asset must be below 2 GiB; this candidate is much smaller. Keep payloads out of Git history.

## Verification

Offline safety checks (no provider calls or database writes):

```sh
docker compose run --rm --no-deps -v ./scripts:/release:ro -v ./config/public_data_policy.json:/policy.json:ro api python -m pytest /release/test_public_data.py -q -p no:cacheprovider
```

Tests cover missing approval evidence, unsafe field/table definitions, changed policy hashes,
tampered/missing/extra payloads, path traversal, unauthorized layers and occupied-database refusal.
Record real clean-install, count/geometry/raster parity, map and overlay verification separately.

Version v3 URL-redaction verification on 2026-12-14:

- National Parks remains excluded. Source/download/evidence URL fields are empty, and its
  owner-confirmed internal-only status is recorded in the review, catalog metadata and policy.
- All 91 payload tables retain their v2 compressed-file hashes. No source data were re-exported
  or changed; v3 updates policy, manifest and checksums only. The v2 restore and integration
  results below apply to the unchanged payload; a separate v3 restore was not repeated.
- 18 offline safety tests passed, and v3 package verification checks its selected sources,
  embedded policy, review records and all file hashes.
- Archive: **1,074,863,452 bytes**, SHA-256:
  `79cf4056993a2d5c07a0a0cf986547fa54847e3c7fc25ab0ad429fccfbd92dc0`.
- Historical v1/v2 policies and archives remain local and ignored; do not upload them because
  their metadata predates this redaction. The current editable review hash is recorded in v3.

Historical v2 validation on 2026-12-14 (Windows Docker Desktop amd64):

- 18 offline safety tests passed, including owner-selection records and manifest tampering.
- A fresh `wisnusite-public-v2` database restored 46 sources and three reference boundaries;
  occupied-database refusal was checked. Source and restored counts and content hashes match
  for all **91 exported tables**, including every selected attribute, geometry and raster tile.
- The research catalog remains at 55 sources and 61 prepared layers. No research application
  state was copied. The v1 package still verifies with its preserved policy.
- Integration checks passed for the reference map, five layer images, two Dane County overlays,
  comparison, CSV/GeoTIFF downloads and test-data cleanup. Edge loaded with 46 catalog entries
  and no JavaScript errors or failed API responses. The isolated local demo uses port 8089;
  the installation instructions above retain the default 8088 for a new user.
- Archive: **1,074,863,295 bytes** (about 1.00 GiB), SHA-256:
  `cfe98ac2c260883dfaef21c94c7c0d5f2d942ea5510de6e1a05c42345f30c65a`.
  This is an owner-selected local candidate; missing publisher-license evidence remains explicit.

Historical v1 validation on 2026-12-14 (five sources; archive and policy preserved):

- 15 offline release-safety tests passed.
- A new public-project volume restored successfully; a second restore was refused because it
  contained user relations. The research database was only read.
- All 12 exported tables have matching row counts and order-independent content hashes for
  every exported field, geometry and raster tile in the source and restored databases.
- The fresh installation had zero research scenarios, runs, jobs, notes, AI usage or workspaces.
- `check_public_install.py` passed: five layer images, two Dane County overlays, comparison,
  CSV/GeoTIFF exports and cleanup of its test runs/scenarios. It requires the package marker
  and empty application state and must only be used on a fresh disposable public installation.
- A separate check prepared a Rails buffer and rasterized it to an overlay-ready mask; its
  test layers were deleted afterwards.
- An Edge browser smoke check loaded the map with no JavaScript errors or failed API responses.
- The local archive is 15,192,514 bytes (about 14.5 MiB), SHA-256:
  `8ff672bebab6cbffa24a971f8178a4d7a30d60727017ead02a3abf27dcffab02`.

The archive and local verification artifacts remain under ignored `data/processed/public-release/`.
No release was uploaded and no Azure resources were modified. Other operating systems and ARM
have not been tested by this change.
