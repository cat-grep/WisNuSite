# Dataset rights and third-party services

Reviewed 2026-12-08. The [MIT license](../LICENSE) covers project-owned code and documentation.
It does not relicense third-party datasets, imagery, service responses or derived products.
The repository distributes filenames, citations and authored metadata, not the research datasets.

## URL recheck and owner review (2026-12-14)

The single [review register](../config/data_license_review.csv) now combines the original licensing
register and the subsequent URL/owner review. It preserves all 56 entries and owner decisions;
55 entries map to current database sources. Original publisher, source URL, licensing status,
action and review date are retained in `publisher`, `inventory_source_url` and `legacy_*` columns.
The URL review's earlier export status is retained in `url_review_export_status`; the
`current_export_status` column reflects the current release policy.
See [configuration files](../config/README.md) for the maintained workflow and historical hashes.
`HIFLD OPEN Flood Hazard Zones` is an inventory-only row, not a second source in the
current database, and shares its link with Floodplain.

Checks covered 43 distinct HTTP(S) source URLs and 10 ArcGIS item records. HTTP success alone
does not establish source identity or rights. HTTP 403, temporary server errors and connection
failures mean automated access was not established, not that a dataset is unavailable to people
or prohibited from redistribution. Four supplied source cells are blank; Ethanol Plants contains
a label rather than a URL. Suggested links are candidates for confirmation, not replacements
silently made to the working import dictionary or UI metadata.

| Inventory label | What the supplied link identifies | Suggested correction to verify against the imported edition |
| --- | --- | --- |
| Farmland Preservation Zoning Districts | STATEWIDE_AEA_gdb | ArcGIS search found STATEWIDE_FP_ZON_gdb, item `c843a7456cbd4fc8ae639234a777fd1d` |
| Farmland Preservation Plan Areas | STATEWIDE_FP_AGRMNT_gdb | STATEWIDE_FP_PLAN_gdb, item `b0d7276d1a8940c192e227dbdc2c34fc` |
| Agricultural Enterprise Areas | STATEWIDE_FP_PLAN_gdb | STATEWIDE_AEA_gdb, item `cd0d86e2d6be42a3aaf73cd647cbf41e` |
| AGRMNT Farmland Preservation Agreements | WI_DRAINAGE_DIST_gdb | STATEWIDE_FP_AGRMNT_gdb, item `ed687031e8d049f98d24ba880317446f`; the catalog also refers to another agreement item, so compare vintages |
| Outstanding and Exceptional Lakes | Rivers and Streams item/layer, same URL as the Streams row | Lakes item `d61b92a431ed4903bfe8e0f98a6ee82d`, layer 7 |

The Heritage Sites link is January 2026 release news, not a license page or proof of which local
edition was imported. It does not resolve the earlier April/September filename/metadata conflict.
Agency homepages, program pages and the DEM search API also need an exact product/edition link.
The initial URL recheck distinguished these issues from the five-source v1 export approval.
The subsequent owner decisions supersede that selection: HydroLAKES is excluded in v2.

### DataLumos candidates

There are **12 DataLumos-linked inventory rows representing 11 distinct projects**. The official
[FAQ](https://www.icpsr.umich.edu/sites/datalumos/faqs) supports open reuse and describes Creative
Commons licensing, but also recognizes restricted-access deposits. Thus DataLumos is useful
positive evidence and a priority for review, rather than either automatic approval or rejection.
The FAQ does not name the exact license of every project edition.

Hospital, transmission-line, public/private-school, prison-boundary, college/university,
refinery and power-plant project pages were readable through the web reader, including their
titles and requested version. Critical Habitat, Floodplain and POL Terminals project pages were
not retrieved in this review. Raw HTTP access returned anti-bot 403 responses for all 11 project
URLs; hospital/transmission download-terms and hospital DDI metadata requests also returned 403.
No login was attempted, download agreement accepted or data file downloaded. A separate suggested
Ethanol Plants V1 project page was readable. Several project pages explicitly state that ICPSR
distributes depositor material without independently checking it; preserve the project citation
and examine the accompanying metadata before adopting a release decision.

For each candidate, record the exact project/version DOI, the named license and its URL, the
upstream use constraints (if any), attribution/modification requirements, and the reviewed local
fields. An item with CC BY/CC0 or a public-domain statement and no conflicting upstream restriction
can be considered for inclusion after matching it to the local source version. A need to sign in
is not itself a redistribution restriction; keep any account details or screenshots containing
personal information out of Git.

Use the review register columns `owner_decision` (`include`, `exclude`, or `hold`),
`owner_evidence_url` and `owner_reviewed_on` (YYYY-MM-DD) for the owner's decisions. Keep the
actual license name and conditions in the review notes. These columns are a review record, not
an executable allowlist: accepted changes must then be applied explicitly to the version-pinned
`public_data_policy.json`, checked for safe attributes and tested in a newly generated package.
The URL recheck itself did not change that policy or archive. The subsequent owner review has now
been applied for v2; the research database and original v1 candidate are preserved.

## Public source-layer package

Scope agreed 2026-12-14: provide every imported source layer whose exact-edition rights permit
redistribution, rather than limiting the release to a small synthetic demonstration. A read-only
inventory of the working database on that date found 55 source catalog layers and 61 prepared
layers; total database size was approximately 1,858 MB, including private application state and
historical tables. This is not the size of the future distributable package.

A conservative local candidate is now built using [the release policy](../config/public_data_policy.json).
The v3 candidate follows 47 inventory includes and nine excludes: 46 actual source layers and three
reference boundaries are selected. One include has no distinct database layer. Nine sources,
including the HydroLAKES subset formerly in v1, and municipal boundaries are omitted. For 42
selected sources the owner supplied an include decision but no evidence URL or review date;
their policy records `license: null` and does not claim independent publisher-license clearance.
National Parks was subsequently confirmed by the owner to be internal agency-to-agency data
that cannot be publicly redistributed. Its source/download URLs have been removed from public
configuration and catalog documentation. It remains excluded, including all derivatives.
The v3 candidate preserves the same selected payload as v2 and records this metadata correction.
Older policies and candidates are retained only in ignored local release storage; do not publish
those historical versions because their metadata predates the URL redaction.
No package has been uploaded or published by this change. The existing 56-row research
inventory and license-review CSV remain background; the version-pinned policy is the export
allowlist. Names or later re-imports cannot silently change an approved version or field schema.
See [Public data installation](PUBLIC_DATA.md) for contents, evidence, attribution and instructions.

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
