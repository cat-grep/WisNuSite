"""CSV-driven inventory and batch import, without per-layer config files."""
import argparse
import csv
import hashlib
import json
import re
import uuid
from pathlib import Path, PureWindowsPath

from osgeo import gdal, ogr
import import_layer as pipeline


def dataset_id(name):
    slug = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")[:14] or "layer"
    return "d_" + slug + "_" + hashlib.sha256(name.encode()).hexdigest()[:6]


def read_rows(path):
    with Path(path).open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        pipeline.require({"Dataset Name", "Vector File Path", "Raster File Path"} <= set(reader.fieldnames or []),
                         "CSV is missing required columns")
        rows = [{key: (value or "").strip() for key, value in row.items() if key is not None}
                for row in reader if any(row.values())]
    names = [row["Dataset Name"] for row in rows]
    pipeline.require(all(names) and len(names) == len(set(names)), "Dataset names must be nonempty and unique")
    ids = [row.get("Dataset ID") or dataset_id(row["Dataset Name"]) for row in rows]
    pipeline.require(len(ids) == len(set(ids)), "Dataset IDs must be unique")
    return rows


def index_files(root):
    index = {}
    for path in root.rglob("*"):
        if path.is_file() and path.relative_to(root).parts[0] != "processed":
            index.setdefault(path.name.casefold(), []).append(path)
    return index


def resolve(root, index, entry):
    # Historical Windows paths are mapped by exact basename; never guess extensions.
    name = PureWindowsPath(entry).name
    matches = index.get(name.casefold(), [])
    pipeline.require(len(matches) == 1, f"Expected one local match for {name}; found {len(matches)}")
    path = matches[0]
    pipeline.source_path(root, str(path.relative_to(root)))
    return path.relative_to(root).as_posix()


def layer_config(common, row, root, index):
    config = {key: value for key, value in common.items() if key not in ("dictionary", "overrides")}
    config.update(common.get("overrides", {}).get(row["Dataset Name"], {}))
    # A pinned Dataset ID keeps a renamed dataset's ID, so scenarios that use it still find it.
    pinned = row.get("Dataset ID", "")
    pipeline.require(not pinned or re.fullmatch(r"d_[a-z0-9_]{1,40}", pinned), f"Invalid Dataset ID {pinned!r}")
    config["dataset_id"] = pinned or dataset_id(row["Dataset Name"])
    # An empty Dataset ID cell is left out, so adding the column does not change any other row's fingerprint.
    config["catalog"] = {key: value for key, value in row.items() if key != "Dataset ID" or value}
    for kind, column in (("vector", "Vector File Path"), ("raster", "Raster File Path")):
        if row[column]:
            config[kind] = resolve(root, index, row[column])
    pipeline.require(config.get("vector") or config.get("raster"), "CSV row has no input paths")
    if config.get("raster"):
        metadata = pipeline.raster_info(root / config["raster"])
        config["expected_source_nodata"] = metadata["nodata"]
        pipeline.require(metadata["nodata"] is not None or common.get("nodata_when_missing") == "nan",
                         "Missing NoData requires shared nodata_when_missing=nan")
    return config


def fingerprint(config, root, legacy=False):
    files = {}
    for key in ("vector", "raster", "reference_raster"):
        if config.get(key):
            path = root / config[key]
            # Include Shapefile companions and raster auxiliary metadata.
            companions = list(path.parent.glob(path.stem + ".*")) if path.suffix.lower() == ".shp" else [path, *path.parent.glob(path.name + ".*")]
            for source in companions:
                if source.is_file():
                    files[source.relative_to(root).as_posix()] = pipeline.checksum(source)
    if legacy:
        config = {k: v for k, v in config.items() if k != "empty_vector"}
        scripts = {"import_all.py": "e34331da3b9a9f551b7c72c0cd5ca724643676e201c1a705ae3653540051b3e0",
                   "import_layer.py": "386b1d4b7294380929ee02632d26a8061a6f0d56e5ec1ee108a10d1fbea2854a"}
        payload = dict(config=config, files=files, scripts=scripts, gdal=gdal.VersionInfo())
    else:
        payload = dict(config=config, files=files, processing_contract=1, gdal=gdal.VersionInfo())
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()


def imported_tables_exist(record):
    tables = [value for key, value in record.get("database", {}).items()
              if key.endswith("_table") and value]
    if not tables:
        return False
    pg = ogr.Open("PG:", update=0)
    pipeline.require(pg is not None, "Cannot connect to database")
    for table in tables:
        pipeline.require(re.fullmatch(r"imports\.[a-z0-9_]+", table), "Invalid ledger table name")
        result = pg.ExecuteSQL(f"SELECT to_regclass('{table}') IS NOT NULL AS present")
        exists = result.GetNextFeature().GetField("present")
        pg.ReleaseResultSet(result)
        if not exists:
            return False
    return True


def registry_record(pg, key):
    result = pg.ExecuteSQL("SELECT record::text AS record FROM imports.dataset_registry WHERE fingerprint=" + pipeline.sql_literal(key))
    feature = result.GetNextFeature()
    record = json.loads(feature.GetField("record")) if feature else None
    pg.ReleaseResultSet(result)
    return record


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", default="/config/import-common.json")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="Inventory only (default)")
    mode.add_argument("--load", action="store_true", help="Prepare and import every valid CSV row")
    parser.add_argument("--only", help="Exact Dataset Name for one-row troubleshooting")
    parser.add_argument("--dictionary", help="Dataset dictionary CSV under /config (default: the shared config's dictionary)")
    args = parser.parse_args()
    common = json.loads(Path(args.config).read_text(encoding="utf-8-sig"))
    dictionary = Path(args.dictionary or common["dictionary"])
    # A git-ignored DataDictionary_Import.local.csv beside the shared one holds the owner's working copy,
    # whose path cells feed the import fingerprints; the shared file lists file names only.
    local = dictionary.with_suffix(".local.csv")
    if not args.dictionary and local.is_file():
        dictionary = local
    rows = read_rows(dictionary)
    if args.only:
        rows = [row for row in rows if row["Dataset Name"] == args.only]
        pipeline.require(rows, "No CSV dataset matches --only")
    root = Path("/source")
    index = index_files(root)
    batch_dir = Path("/work/batches")
    batch_dir.mkdir(parents=True, exist_ok=True)
    # Atomic local lock prevents two batch processes racing on the same ledger.
    lock = batch_dir / ".running"
    try:
        handle = lock.open("x")
    except FileExistsError:
        raise SystemExit("Another batch is running, or a prior process was interrupted. Inspect /work/batches/.running.")
    run_id = uuid.uuid4().hex[:12]
    handle.write(run_id)
    handle.close()
    summary = {"batch_id": run_id, "mode": "load" if args.load else "check", "layers": []}
    summary_path = batch_dir / (run_id + ".json")
    ledger_path = batch_dir / "imported.json"
    try:
        ledger = json.loads(ledger_path.read_text()) if ledger_path.exists() else {}
        registry = None
        if args.load:
            registry = ogr.Open("PG:", update=1)
            pipeline.require(registry is not None, "Cannot connect to database")
            pipeline.ensure_registry(registry)
            # Serialize across checkouts as well as the local file lock.
            result = registry.ExecuteSQL("SELECT pg_advisory_lock(7783071)")
            if result is not None:
                registry.ReleaseResultSet(result)
        for row in rows:
            entry = {"dataset": row["Dataset Name"]}
            try:
                config = layer_config(common, row, root, index)
                entry["dataset_id"] = config["dataset_id"]
                entry["inputs"] = {k: config[k] for k in ("vector", "raster") if k in config}
                entry["mode"] = "pair" if len(entry["inputs"]) == 2 else next(iter(entry["inputs"])) + "_only"
                entry["status"] = "ready"
                if args.load:
                    key = fingerprint(config, root)
                    previous = ledger.get(config["dataset_id"], {})
                    existing = registry_record(registry, key)
                    if existing and imported_tables_exist(existing):
                        entry.update(status="skipped_unchanged", database=existing["database"])
                    elif previous.get("fingerprint") in (key, fingerprint(config, root, legacy=True)) and imported_tables_exist(previous):
                        pipeline.register_import(registry, key, config["dataset_id"], previous)
                        entry.update(status="skipped_unchanged", database=previous["database"])
                    else:
                        config["import_fingerprint"] = key
                        report, path = pipeline.run(config, do_load=True)
                        entry.update(status=report["status"], report=str(path))
                        if report["status"] == "imported":
                            entry["database"] = report["database"]
                            ledger[config["dataset_id"]] = {"fingerprint": key, "database": report["database"], "report": str(path)}
                            tmp = ledger_path.with_suffix(".tmp")
                            tmp.write_text(json.dumps(ledger, indent=2), encoding="utf-8")
                            tmp.replace(ledger_path)
                        elif report["status"] == "failed":
                            entry["error"] = report.get("error", report.get("error_type", "Unknown failure"))
            except Exception as exc:
                entry.update(status="failed", error=str(exc) if isinstance(exc, ValueError) else type(exc).__name__)
            summary["layers"].append(entry)
            print(entry["status"], entry["dataset"], entry.get("error", ""), flush=True)
            summary_path.write_text(json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")
    finally:
        registry = None
        lock.unlink(missing_ok=True)
    failed = sum(item["status"] == "failed" for item in summary["layers"])
    print(f"Summary: {summary_path}; total={len(rows)}, failed={failed}")
    return int(failed > 0)


if __name__ == "__main__":
    raise SystemExit(main())
