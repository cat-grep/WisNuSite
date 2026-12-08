"""Validate and normalize a configured vector/raster pair, optionally load PostGIS.

Run in the GIS container. Originals are read-only; every run has its own outputs.
No filename-based CRS assumptions, missing-CRS overrides, or silent feature skips.
"""
import argparse
import hashlib
import json
import math
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path

from osgeo import gdal, ogr, osr

gdal.UseExceptions()
ogr.UseExceptions()


class EmptyLayer(Exception):
    pass


def sql_literal(value):
    return "'" + value.replace("'", "''") + "'"


def ensure_registry(pg):
    pg.ExecuteSQL("CREATE SCHEMA IF NOT EXISTS imports")
    pg.ExecuteSQL("CREATE TABLE IF NOT EXISTS imports.dataset_registry ("
                  "fingerprint text PRIMARY KEY, dataset_id text NOT NULL, record jsonb NOT NULL, "
                  "created_at timestamptz NOT NULL DEFAULT now())")


def register_import(pg, key, dataset_id, record):
    pg.ExecuteSQL("INSERT INTO imports.dataset_registry(fingerprint,dataset_id,record) VALUES (" +
                  sql_literal(key) + "," + sql_literal(dataset_id) + "," +
                  sql_literal(json.dumps(record)) + "::jsonb) ON CONFLICT(fingerprint) "
                  "DO UPDATE SET record=excluded.record, dataset_id=excluded.dataset_id")


def quarantine_collapsed(path, output):
    ds = ogr.Open(str(path), update=1)
    layer = ds.GetLayer(0)
    rejected = []
    for feature in layer:
        geometry = feature.GetGeometryRef()
        if geometry is not None and geometry.GetGeometryName() in ("POINT", "MULTIPOINT", "LINESTRING", "MULTILINESTRING"):
            rejected.append(feature.Clone())
    if rejected:
        quarantine = ogr.GetDriverByName("GPKG").CreateDataSource(str(output / "quarantine.gpkg"))
        saved = quarantine.CreateLayer("collapsed_polygons", layer.GetSpatialRef(), ogr.wkbUnknown)
        definition = layer.GetLayerDefn()
        for i in range(definition.GetFieldCount()):
            saved.CreateField(definition.GetFieldDefn(i))
        ds.StartTransaction()
        for feature in rejected:
            copy = ogr.Feature(saved.GetLayerDefn())
            copy.SetFrom(feature)
            copy.SetFID(feature.GetFID())
            saved.CreateFeature(copy)
            layer.DeleteFeature(feature.GetFID())
        ds.CommitTransaction()
        saved = quarantine = None
    return [feature.GetFID() for feature in rejected]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def checksum(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def source_path(root, filename):
    path = (root / filename).resolve()
    require(path.is_relative_to(root.resolve()), "Source must be inside /source")
    require(path.is_file(), f"Missing source: {filename}")
    if path.suffix.lower() == ".shp":
        for suffix in (".shx", ".dbf", ".prj"):
            require(path.with_suffix(suffix).is_file(), f"Missing {path.stem}{suffix}")
    return path


def vector_info(path):
    ds = gdal.OpenEx(str(path), gdal.OF_VECTOR)
    require(ds is not None and ds.GetLayerCount() == 1, "Expected one vector layer")
    layer = ds.GetLayer(0)
    srs = layer.GetSpatialRef()
    require(srs is not None, "Vector CRS missing; do not infer it from filename")
    stats = {"count": 0, "invalid": 0, "empty": 0, "types": {}, "crs": srs.ExportToWkt()}
    for feature in layer:
        stats["count"] += 1
        geometry = feature.GetGeometryRef()
        if geometry is None or geometry.IsEmpty():
            stats["empty"] += 1
            continue
        name = geometry.GetGeometryName()
        stats["types"][name] = stats["types"].get(name, 0) + 1
        if not geometry.IsValid():
            stats["invalid"] += 1
    return stats


def raster_info(path):
    ds = gdal.Open(str(path))
    require(ds is not None and ds.RasterCount == 1, "Expected a single-band raster")
    require(bool(ds.GetProjection()), "Raster CRS missing; cannot reproject safely")
    band = ds.GetRasterBand(1)
    nodata = band.GetNoDataValue()
    if isinstance(nodata, float) and math.isnan(nodata):
        nodata = "NaN"
    return {"width": ds.RasterXSize, "height": ds.RasterYSize,
            "crs": ds.GetProjection(), "transform": list(ds.GetGeoTransform()),
            "nodata": nodata, "pixel_type": gdal.GetDataTypeName(band.DataType)}


def prepare(config, output, report):
    root = Path("/source")
    require(config.get("vector") or config.get("raster"), "Specify vector or raster input")
    vector = source_path(root, config["vector"]) if config.get("vector") else None
    raster = source_path(root, config["raster"]) if config.get("raster") else None
    require(config["target_srid"] == 3071, "Project target must be EPSG:3071")
    require(config["resolution"] == 100, "Project grid must use 100 m cells")
    require(not raster or config.get("resampling") in ("near", "mode", "bilinear", "average"),
            "Specify an explicitly reviewed resampling method")
    reference = None
    warp_grid = dict(xRes=100, yRes=100, targetAlignedPixels=True)
    if config.get("reference_raster"):
        reference_path = source_path(root, config["reference_raster"])
        reference = raster_info(reference_path)
        target_srs = osr.SpatialReference()
        target_srs.ImportFromEPSG(3071)
        require(bool(osr.SpatialReference(reference["crs"]).IsSame(target_srs)),
                "Reference grid must be EPSG:3071")
        transform = reference["transform"]
        require(all(math.isclose(transform[i], expected, rel_tol=0, abs_tol=1e-9)
                    for i, expected in ((1, 100), (2, 0), (4, 0), (5, -100))),
                "Reference grid must be north-up with 100 m pixels")
        width, height = reference["width"], reference["height"]
        # Explicit extent + dimensions retain a fractional origin. -tap would move it.
        warp_grid = dict(outputBounds=(transform[0], transform[3]-100*height,
                                       transform[0]+100*width, transform[3]),
                         width=width, height=height)
        report["reference_grid"] = dict(reference, filename=config["reference_raster"],
                                        sha256=checksum(reference_path), mask_applied=False)
    require(raster or reference, "Vector-only rasterization requires a reference_raster")
    report["source"] = {}
    for kind, path in (("vector", vector), ("raster", raster)):
        if path:
            report["source"][kind] = vector_info(path) if kind == "vector" else raster_info(path)
            report["source"][kind + "_sha256"] = checksum(path)
    original = report["source"]
    if vector and original["vector"]["count"] == 0 and config.get("empty_vector") == "skip":
        raise EmptyLayer("Source vector has zero features; no tables created")
    require(not vector or (original["vector"]["count"] > 0 and original["vector"]["empty"] == 0),
            "Empty or missing source geometries require review")
    require(not raster or original["raster"]["nodata"] == config["expected_source_nodata"],
            "Source NoData differs from configured expectation")
    missing_nodata = bool(raster and original["raster"]["nodata"] is None)
    require(not missing_nodata or config.get("nodata_when_missing") == "nan",
            "Missing NoData requires nodata_when_missing=nan")
    if missing_nodata:
        require(original["raster"]["pixel_type"] in ("Byte", "Int8", "Int16", "UInt16", "Int32", "UInt32", "Float32", "Float64"),
                "Cannot safely convert this pixel type to Float64")
        report["nodata_policy"] = "No source nodata: retain valid values including zero; use Float64 NaN for output gaps"

    vector_out = output / "vector.gpkg" if vector else None
    if vector:
        translated = gdal.VectorTranslate(str(vector_out), str(vector), format="GPKG",
                                     dstSRS="EPSG:3071", makeValid=True,
                                     geometryType="PROMOTE_TO_MULTI", layerName="features")
        require(translated is not None, "Vector transformation failed")
        translated = None
        if config.get("quarantine_collapsed_polygons"):
            require(set(original["vector"]["types"]) <= {"POLYGON", "MULTIPOLYGON"},
                    "Collapsed-polygon policy requires a polygon-only source")
            rejected = quarantine_collapsed(vector_out, output)
            report["quarantine"] = {"count": len(rejected), "prepared_fids": rejected,
                                     "file": "quarantine.gpkg" if rejected else None,
                                     "reason": "Polygon repair collapsed to point/line"}
    raster_out = output / "raster.tif"
    if raster:
        nodata = original["raster"]["nodata"]
        source_nodata = float("nan") if nodata == "NaN" else nodata
        warp_type = {"outputType": gdal.GDT_Float64} if missing_nodata else {}
        if config.get("raster_source_crs"):
            source_srs = osr.SpatialReference()
            source_srs.SetFromUserInput(config["raster_source_crs"])
            warp_type["srcSRS"] = source_srs.ExportToWkt()
            report["source_crs_override"] = {"raster": config["raster_source_crs"],
                                             "reason": "Explicit configured source CRS; original file unchanged"}
        warped = gdal.Warp(str(raster_out), str(raster), format="GTiff", dstSRS="EPSG:3071",
                       **warp_grid,
                       **warp_type,
                       resampleAlg=config["resampling"],
                       srcNodata=source_nodata,
                       dstNodata=float("nan") if missing_nodata else source_nodata,
                       creationOptions=["TILED=YES", "COMPRESS=DEFLATE", "BIGTIFF=IF_SAFER"])
        require(warped is not None, "Raster transformation failed")
        warped = None
    else:
        policy = config.get("rasterize", {})
        require(set(policy) <= {"all_touched"}, "Only binary presence rasterization is supported")
        touched = policy.get("all_touched", False)
        require(isinstance(touched, bool), "all_touched must be boolean")
        generated = gdal.GetDriverByName("GTiff").Create(
            str(raster_out), reference["width"], reference["height"], 1, gdal.GDT_Byte,
            options=["TILED=YES", "COMPRESS=DEFLATE"])
        generated.SetProjection(reference["crs"])
        generated.SetGeoTransform(reference["transform"])
        generated.GetRasterBand(1).SetNoDataValue(255)
        generated.GetRasterBand(1).Fill(0)
        result = gdal.Rasterize(generated, str(vector_out), burnValues=[1], allTouched=touched)
        require(result == 1, "Rasterization failed")
        generated = None
        report["rasterization"] = {"burn_value": 1, "background": 0, "nodata": 255,
                                   "all_touched": touched, "mask_applied": False,
                                   "meaning": "Feature presence, not coverage fraction, buffer or distance"}
    after = {"raster": raster_info(raster_out)}
    if vector:
        after["vector"] = vector_info(vector_out)
    report["prepared"] = after
    require(not vector or after["vector"]["count"] + report.get("quarantine", {}).get("count", 0) == original["vector"]["count"], "Feature count changed")
    require(not vector or (after["vector"]["invalid"] == 0 and after["vector"]["empty"] == 0),
            "Geometry remains invalid/empty after repair")
    families = {"POINT": "point", "MULTIPOINT": "point", "LINESTRING": "line",
                "MULTILINESTRING": "line", "POLYGON": "polygon", "MULTIPOLYGON": "polygon"}
    require(not vector or
            {families.get(t, t) for t in after["vector"]["types"]} ==
            {families.get(t, t) for t in original["vector"]["types"]},
            "Geometry type changed unexpectedly; review repair before importing")
    target = osr.SpatialReference()
    target.ImportFromEPSG(3071)
    for kind in after:
        actual = osr.SpatialReference(after[kind]["crs"])
        require(bool(actual.IsSame(target)), f"{kind} CRS does not match target")
    gt = after["raster"]["transform"]
    require(all(math.isclose(gt[i], expected, rel_tol=0, abs_tol=1e-9)
                for i, expected in ((1, 100), (2, 0), (4, 0), (5, -100))),
            "Incorrect pixel size/rotation")
    if reference:
        require(all(math.isclose(a, b, rel_tol=0, abs_tol=1e-7)
                    for a, b in zip(gt, reference["transform"])), "Reference origin/alignment mismatch")
        require(all(after["raster"][key] == reference[key] for key in ("width", "height")),
                "Reference dimensions mismatch")
    else:
        require(all(math.isclose(gt[i] / 100, round(gt[i] / 100), rel_tol=0, abs_tol=1e-8)
                    for i in (0, 3)), "Raster grid is not aligned to 100 m origin")
    expected_nodata = "NaN" if missing_nodata else (original["raster"]["nodata"] if raster else 255)
    require(after["raster"]["nodata"] == expected_nodata, "NoData changed")
    report["warnings"] = [
        "Reference grid controls extent and alignment only; its pixel values and mask are not applied."
        if reference else "Aligned rasters may still have different extents; a shared analysis extent/mask is required.",
        "Source AREA/PERIMETER attributes are retained, not recalculated after geometry repair.",
        "NoData is not converted to a valid zero or absence value."]
    return vector_out, raster_out


def load(config, vector, raster, run_id, report):
    """Publish new uniquely named tables atomically. No existing tables are replaced."""
    name = config["dataset_id"] + "_" + run_id
    vector_table, raster_table = name + "_vector", name + "_raster"
    pg = ogr.Open("PG:", update=1)  # libpq reads PG* environment, never log credentials
    require(pg is not None, "Cannot connect to PostGIS")

    def sql(statement):
        result = pg.ExecuteSQL(statement)
        if result is not None:
            pg.ReleaseResultSet(result)

    sql("CREATE SCHEMA IF NOT EXISTS imports")
    # VectorTranslate uses its own connection. A staging table is never a published result.
    stage = "stage_" + run_id
    if vector:
        translated = gdal.VectorTranslate("PG:", str(vector), format="PostgreSQL",
                                     layerName=stage,
                                     layerCreationOptions=["SCHEMA=imports", "GEOMETRY_NAME=geom"])
        require(translated is not None, "Vector staging import failed")
        translated = None
    committed = False
    try:
        sql("BEGIN")
        sql("SET LOCAL postgis.gdal_enabled_drivers = 'GTiff'")
        sql(f'CREATE TABLE imports."{raster_table}" (rid bigserial PRIMARY KEY, rast raster NOT NULL)')
        ds = gdal.Open(str(raster))
        tiles = 0
        for y in range(0, ds.RasterYSize, 256):
            for x in range(0, ds.RasterXSize, 256):
                memory_file = f"/vsimem/{run_id}.tif"
                tile = gdal.Translate(memory_file, ds, format="GTiff",
                                      srcWin=[x, y, min(256, ds.RasterXSize-x), min(256, ds.RasterYSize-y)],
                                      creationOptions=["COMPRESS=DEFLATE"])
                require(tile is not None, "Tile creation failed")
                tile = None
                payload = bytes(gdal.VSIGetMemFileBuffer_unsafe(memory_file)).hex()
                gdal.Unlink(memory_file)
                sql(f'INSERT INTO imports."{raster_table}" (rast) '
                    f"VALUES (ST_FromGDALRaster(decode('{payload}', 'hex'), 3071))")
                tiles += 1
        sql(f'CREATE INDEX ON imports."{raster_table}" USING gist (ST_ConvexHull(rast))')
        if vector:
            result = pg.ExecuteSQL(f'SELECT count(*) AS n FROM imports."{stage}"')
            count = result.GetNextFeature().GetField("n")
            pg.ReleaseResultSet(result)
            require(count == report["prepared"]["vector"]["count"], "Database vector count mismatch")
        result = pg.ExecuteSQL(f'SELECT count(*) AS n FROM imports."{raster_table}" '
                               'WHERE ST_SRID(rast) = 3071 AND ST_ScaleX(rast) = 100 '
                               'AND ST_ScaleY(rast) = -100')
        count = result.GetNextFeature().GetField("n")
        pg.ReleaseResultSet(result)
        require(count == tiles, "Database raster validation failed")
        if vector:
            sql(f'ALTER TABLE imports."{stage}" RENAME TO "{vector_table}"')
        record = {"database": {"vector_table": "imports."+vector_table if vector else None,
                                "raster_table": "imports."+raster_table, "raster_tiles": tiles},
                  "run_id": run_id, "config": config,
                  "source": report.get("source"), "quarantine": report.get("quarantine")}
        if config.get("import_fingerprint"):
            ensure_registry(pg)
            register_import(pg, config["import_fingerprint"], config["dataset_id"], record)
        sql("COMMIT")
        committed = True
        report["database"] = {"vector_table": "imports."+vector_table if vector else None,
                              "raster_table": "imports."+raster_table, "raster_tiles": tiles}
    finally:
        if not committed:
            sql("ROLLBACK")
            if vector:
                sql(f'DROP TABLE IF EXISTS imports."{stage}"')


def run(config, do_load=False):
    require(re.fullmatch(r"[a-z][a-z0-9_]{0,23}", config["dataset_id"]), "Invalid dataset ID")
    run_id = uuid.uuid4().hex[:12]
    output = Path("/work") / config["dataset_id"] / run_id
    output.mkdir(parents=True, exist_ok=False)
    report = {"run_id": run_id, "started_at": datetime.now(timezone.utc).isoformat(),
              "config": config, "gdal_version": gdal.VersionInfo("--version"),
              "script_sha256": checksum(Path(__file__)), "status": "started"}
    try:
        vector, raster = prepare(config, output, report)
        report["status"] = "prepared"
        if do_load:
            load(config, vector, raster, run_id, report)
            report["status"] = "imported"
    except EmptyLayer as exc:
        report.update(status="skipped_empty", reason=str(exc))
    except Exception as exc:
        report["status"] = "failed"
        report["error_type"] = type(exc).__name__
        # Database errors can include connection details. Do not put them in reports.
        if isinstance(exc, ValueError):
            report["error"] = str(exc)
        print("FAILED:", report.get("error", "Processing error; no successful import reported."))
    finally:
        report["finished_at"] = datetime.now(timezone.utc).isoformat()
        (output / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
        print("Report:", output / "report.json")
    print("Status:", report["status"])
    if "database" in report:
        print(json.dumps(report["database"], indent=2))
    return report, output / "report.json"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("config")
    parser.add_argument("--load", action="store_true", help="Import only after preparation passes")
    args = parser.parse_args()
    report, _ = run(json.loads(Path(args.config).read_text()), args.load)
    return int(report["status"] == "failed")


if __name__ == "__main__":
    raise SystemExit(main())
