# Configuration files

| File | Purpose |
| --- | --- |
| `DataDictionary_Import.csv` | Research import inventory: dataset names, public source links, publishers and input filenames. Not a download manifest or redistribution approval. |
| `import-common.json` | Batch importer settings and source-specific processing overrides. Used by `scripts/import_all.py`. |
| `catalog/layer_metadata.csv` | Dataset descriptions, limitations and citations used by the API's Information cards. Keyed by database layer ID, unlike the import inventory. |
| `data_license_review.csv` | The single editable rights-review register: all 56 inventory entries, URL findings, owner decisions and historical licensing notes. |
| `public_data_policy.json` | Frozen v3 export/restore allowlist: exact versions, selected attributes, evidence and owner decisions. Editing it invalidates the existing package hash. |
| `litellm.yaml` | Optional AI gateway configuration. Credentials come from environment variables; never add keys here. |

The import inventory and catalog metadata have different runtime consumers and identifiers.
The rights register is a human review record; the release policy is a version-pinned machine
allowlist. They must not be substituted for one another.

## Rights-review workflow

Edit `data_license_review.csv`, particularly `owner_decision` (`include`, `exclude`, `hold`),
`owner_evidence_url` and `owner_reviewed_on`. Preserve the exact edition, license name and
conditions in the notes. An owner include decision does not establish publisher permission.

- `source_url_as_supplied`, URL findings and `checked_on` describe the URL review.
- `current_export_status` reflects the current release policy;
  changing the owner decision alone does not regenerate a policy or archive.
- `url_review_export_status` preserves the earlier URL-review snapshot.
- `publisher`, `inventory_source_url` and `legacy_*` retain the former licensing register's
  contents, including historical statuses and dates; they are not new clearance decisions.

The two previous review tables were joined by exact dataset name without dropping any inventory
entry or owner decision. A subsequent owner correction confirmed that National Parks data were
provided internally between agencies and cannot be redistributed. Its URLs are removed from
public configuration, its exclusion remains explicit, and v3 records the corrected register hash.
Older policies and packages are retained only under ignored `data/processed/public-release/`
as local historical records. They must not be uploaded: they predate the URL redaction. The
current policy embeds the owner decisions used for v3. Future releases must record the new
input path and hash.

See [data rights](../docs/DATA_RIGHTS.md) and [public package installation](../docs/PUBLIC_DATA.md).

## Local imports

Keep private source paths in `DataDictionary_Import.local.csv`. When present, the batch importer
uses it instead of the shared dictionary. It is ignored by Git and must not be deleted merely
to tidy the public repository: its path cells are part of research import fingerprints.

CSV and single-layer JSON templates live in the [import guide](../docs/DATA_IMPORT.md), rather
than duplicate files here. Save custom examples as `*.local.csv` or `*.local.json`; both are
ignored. Keep dataset files, dumps, credentials and import reports outside tracked configuration.
