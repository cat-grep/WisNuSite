# Dataset rights and third-party services

Reviewed 2026-12-08. The [MIT license](../LICENSE) covers project-owned code and documentation.
It does not relicense third-party datasets, imagery, service responses or derived products.
The repository distributes filenames, citations and authored metadata, not the research datasets.

## Planned public source-layer package

Scope agreed 2026-12-14: provide every imported source layer whose exact-edition rights permit
redistribution, rather than limiting the release to a small synthetic demonstration. A read-only
inventory of the working database on that date found 55 source catalog layers and 61 prepared
layers; total database size was approximately 1,858 MB, including private application state and
historical tables. This is not the size of the future distributable package.

The public package has not been built or cleared. The existing 56-row research inventory and
license-review CSV are inputs to review, not an export allowlist. Release decisions must be keyed
to actual database layer IDs and selected version IDs so names or later re-imports cannot silently
change the contents. Review administrative boundaries and the analysis grid as dependencies too.

- Include all cleared source geometry, safe attributes and cleared analysis raster representations,
  with publisher attribution, exact-edition license evidence, processing history and checksums.
- For each source, distinguish approved, awaiting evidence and restricted; record the reason for
  an omission and a publisher acquisition link. Unverified does not mean permanently excluded.
- Build a fresh distribution database using an explicit allowlist. Do not copy the full research
  dump and merely hide restricted layers: earlier imports, derived tables and registry records
  can retain those data. The private handoff exporter is not a public-release exporter.
- Exclude the 61 user-prepared layers by default, along with user scenarios, runs/results, notes,
  assistant usage, workspace state and local paths. Any future published example output needs a
  separate dependency and rights review.
- Version the data package separately from code and provide a compatible code revision, a manifest,
  restore instructions and a clean-install verification. Publish large data files as release assets
  or at a dedicated data repository, not in the source Git history. GitHub Release assets must each
  be below 2 GiB; measure the final compressed package and split it if necessary, then verify every
  part before restore ([GitHub limits](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases)).

Before calling the package complete, compare its source list with all 55 database sources, account
for every omission, check fields for personal information, restore into a new database and verify
that catalog, preparation and overlay work without any excluded research inputs. Existing research
data and the working database remain unchanged during packaging.

The [review register](../config/data_license_review.csv) covers every one of the 56 import
inventory rows. It is a review aid, not a redistribution allowlist. Most rows still need the
terms for the exact downloaded edition; a government publisher, HIFLD label, public URL or
DataLumos mirror alone does not establish permission. The 55-row UI catalog is a separate
snapshot and is not a one-to-one record of all inventory entries.

## Sources requiring particular attention

| Source / project layers | Evidence and status | Public-release treatment |
| --- | --- | --- |
| TomTom / Esri USA Parks (`Other Parks`) | The [item page](https://www.arcgis.com/home/item.html?id=578968f975774d3fab79fe56c8c90941) identifies TomTom and refers to product-specific [redistribution rights](https://www.esri.com/en-us/legal/redistribution-rights). Permission for this downloaded edition is unverified; the item also carries a December 2026 retirement notice | Keep the source citation. Do not include its geometry, raster derivatives or data-serving demo until the applicable rights are documented; replace with a cleared source if needed |
| Protected Planet (`Heritage Sites`, WDPA/WDOECM) | [Current terms](https://www.protectedplanet.net/en/legal) restrict commercial use and redistribution, including download-enabled interactive maps; downloaded-edition terms also need retention | Exclude data and dependent downloadable products from a public demo unless permission is documented. Noncommercial research use does not establish redistribution rights |
| ORNL LandScan Global 2024 (`NRC population-density screen`, density-based population centers) | ORNL [announced a Creative Commons release](https://www.ornl.gov/news/public-release-ornl-global-population-distribution-data-aids-humanitarian-support/). The exact license/citation accompanying the local 2024 download has not been verified | Do not label LandScan categorically proprietary. Retain the exact edition's license and citation, identify transformations, and verify derivative distribution before sharing |
| HydroLAKES (`Cooling Water ... Hydro Lakes`) | The [publisher identifies CC BY 4.0](https://www.hydrosheds.org/products/hydrolakes) | Preserve attribution, license link and modification notice when sharing derivatives; check the provenance of any additional attributes and upstream processing |
| WisDOT ports digitized from a map | Catalog says a georeferenced 2026 commercial ports map, but has no source URL | Record the exact map, edition, digitization method and reuse permission before distributing the derived points |
| U.S. federal, Wisconsin, HIFLD and mirrored datasets | Sources are identified in the inventory/catalog; an edition-specific terms review is incomplete | Retain publisher metadata and citations; check third-party components, download notices, attribution and any sensitive fields separately |

Current web terms are evidence for review, not proof of the terms accepted with an older download.
The catalog's Heritage Sites edition and the inventory filename disagree (September versus April
2026). The UI metadata now marks that edition unverified rather than claiming either is the
imported version. Confirm it from the local import report and source package before release.

## What to record before sharing data

For each input, retain its publisher, exact title/version, download date and source URL, original
license/terms and date, required attribution, modification notice, and evidence for redistribution,
public display, derivative outputs and API/download access. Preserve license evidence privately
if it contains account or contract details. Add a public citation or permission summary to the
register after review; do not paste private agreements into Git.

Reprojection, clipping, thresholding, rasterization, buffering and combining layers do not by
themselves establish new redistribution rights. Database dumps include source/derived data,
scenarios, runs and notes. Result rasters, cell queries, attribute tables, screenshots and
comparison reports also need review under their inputs' terms. Use a separate clean demo database
to avoid exposing private research outputs through retained history or direct endpoint access.

## Services and bundled assets

- **Lucide:** locally bundled SVGs retain the [upstream license](../frontend/vendor/lucide/LICENSE).
  Other dependency licenses remain applicable; the project MIT license does not replace them.
- **USGS imagery:** requested from the provider, not bundled. Retain imagery attribution and
  follow the [National Map usage policy](https://www.usgs.gov/faqs/what-are-terms-uselicensing-map-services-and-data-national-map).
- **Geoapify:** search requests leave the server for the configured provider. Review the
  account's terms and required attribution before hosting; keep the API key server-side.
- **AI providers through LiteLLM:** requests include user text and selected workspace/catalog
  context. Review the selected provider's current retention and data-sharing settings before
  sending restricted or personal material. A local gateway does not make upstream inference local.
- **Google Maps / Street View / Earth:** the app opens external location links; it does not
  redistribute those providers' imagery.
