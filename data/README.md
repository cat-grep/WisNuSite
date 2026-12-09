# Data layers

Everything in `data/` except this README is ignored by Git: no research dataset is distributed with the
repository. Put your source files here; Compose mounts the folder read-only at `/source` for the
importer (`gis` service) and the database. Shapefiles need their companion files (`.shx`, `.dbf`,
and `.prj` for the source CRS), not just `.shp`.

The importer finds each file by the name given in the dictionary CSV
([config/DataDictionary_Import.csv](../config/DataDictionary_Import.csv)), anywhere under `data/`;
a name must match exactly one file. See [Data import](../docs/DATA_IMPORT.md) for the commands and
checks.

## Grid and coordinate system

Analysis uses EPSG:3071 (NAD83(HARN) / Wisconsin Transverse Mercator) on a statewide 100 m grid.
The importer checks each source's actual CRS and transforms it rather than assigning the target
SRID, and checks raster alignment, pixel size and NoData against the reference grid. Rasters are
stored as PostGIS Raster in-database tiles; GeoTIFF is an input format only. The API classifies
each raster as a 0/1 mask, a presence-only raster (absence stored as NoData) or values; see
[Backend](../docs/BACKEND.md).

`admin-boundaries/` holds the boundary files described in
[Data import](../docs/DATA_IMPORT.md#administrative-reference-boundaries), including the unmodified
Natural Earth countries zip (public domain).

## What to record for each dataset

| Field | Information |
| --- | --- |
| Source | Publisher, dataset title and download URL |
| Version | Publication or version date and download date |
| License | Redistribution permission and required attribution |
| Integrity | File name and checksum |
| Geometry | File format, geometry type, source CRS and target SRID |
| Destination | Database schema, table, columns and units |
| Import | Repeatable command and behavior on re-import |
| Validation | Expected feature count and geometry checks |

The importer records sources, versions, CRS, counts and checksums in `imports.dataset_registry`.
Publisher, source, preprocessing and limitations shown in the interface come from
[config/catalog/layer_metadata.csv](../config/catalog/layer_metadata.csv).

Do not commit research datasets or database/analysis exports; link to the publisher instead.
Ignore rules do not remove previously tracked files or historical copies. The code's MIT license
does not cover inputs or derived products. See [Dataset rights](../docs/DATA_RIGHTS.md) and the
[per-row review register](../config/data_license_review.csv) before sharing a database, screenshot,
report or public demo. Keep raw evaluation transcripts and user notes private unless reviewed.
