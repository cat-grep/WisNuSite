"""Import versioned reference boundaries, without creating overlay rasters.

Run: docker compose run --rm gis python /scripts/import_boundaries.py
"""
import hashlib
import json
import uuid
from pathlib import Path

from osgeo import gdal, ogr
from import_layer import ensure_registry, register_import, require

gdal.UseExceptions()
ogr.UseExceptions()
ROOT = Path('/source/admin-boundaries')
SOURCES = {
    'states': 'cb_2025_us_state_500k_EPSG3071.geojson',
    'counties': 'WI_CensusCBF_Counties_2023_EPSG3071.geojson',
}


def execute(pg, statement):
    result = pg.ExecuteSQL(statement)
    if result is not None:
        pg.ReleaseResultSet(result)


def scalar(pg, statement):
    result = pg.ExecuteSQL(statement)
    try:
        return result.GetNextFeature().GetField(0)
    finally:
        pg.ReleaseResultSet(result)


def run():
    pg = ogr.Open('PG:', update=1)
    require(pg is not None, 'PostGIS connection failed')
    ensure_registry(pg)
    execute(pg, 'CREATE SCHEMA IF NOT EXISTS admin')
    # Serialize publication by this importer; retained versions are never overwritten.
    execute(pg, 'SELECT pg_advisory_lock(3071, 72056)')
    try:
        for kind, filename in SOURCES.items():
            path = ROOT / filename
            require(path.is_file(), f'Missing source: {filename}')
            source = ogr.Open(str(path))
            require(source is not None and source.GetLayerCount() == 1, 'Expected one vector layer')
            layer = source.GetLayer(0)
            require(layer.GetSpatialRef() is not None, 'Source CRS is required')
            source_crs = layer.GetSpatialRef().ExportToWkt()
            count = layer.GetFeatureCount()
            require(count > 0, 'Empty boundary source')
            names = {field.GetName() for field in layer.schema}
            require({'GEOID', 'NAME', 'STATEFP'} <= names, 'Required boundary attributes missing')
            missing_geometry = [f.GetField('GEOID') for f in layer if f.GetGeometryRef() is None]
            layer.ResetReading()
            if kind == 'counties':
                require(all(f.GetField('STATEFP') == '55' for f in layer), 'Expected Wisconsin counties')
            else:
                require(any(f.GetField('STATEFP') == '55' for f in layer), 'Wisconsin state missing')
            source = None
            digest = hashlib.sha256(path.read_bytes() + b'boundary-v1:EPSG3071:makevalid').hexdigest()
            table = f'admin_{kind}_{digest[:16]}'
            exists = scalar(pg, f"SELECT to_regclass('imports.{table}') IS NOT NULL")
            stage = 'boundary_stage_' + uuid.uuid4().hex[:12]
            if not exists:
                loaded = gdal.VectorTranslate('PG:', str(path), format='PostgreSQL',
                    layerName=stage, dstSRS='EPSG:3071', geometryType='PROMOTE_TO_MULTI',
                    makeValid=True, layerCreationOptions=['SCHEMA=imports', 'GEOMETRY_NAME=geom', 'SPATIAL_INDEX=GIST'])
                require(loaded is not None, 'Boundary import failed')
                loaded = None
            target = table if exists else stage
            try:
                execute(pg, 'BEGIN')
                valid = scalar(pg, f'''SELECT count(*) FROM imports."{target}"
                    WHERE geom IS NOT NULL AND NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
                    AND ST_SRID(geom)=3071 AND GeometryType(geom) IN ('POLYGON','MULTIPOLYGON')''')
                require(valid == count - len(missing_geometry), f'Boundary geometry/count validation failed: expected {count - len(missing_geometry)}, valid {valid}; '
                        + str(scalar(pg, f'''SELECT json_agg(t)::text FROM
                            (SELECT ST_SRID(geom) AS srid, GeometryType(geom) AS type,
                                    ST_IsValid(geom) AS valid, count(*) AS n
                             FROM imports."{target}" GROUP BY 1,2,3) t''')))
                missing = scalar(pg, f'''SELECT coalesce(json_agg(geoid ORDER BY geoid), '[]')::text
                    FROM imports."{target}" WHERE geom IS NULL''')
                require(sorted(json.loads(missing)) == sorted(missing_geometry), 'Unexpected loss of geometry')
                unique = scalar(pg, f'SELECT count(DISTINCT geoid) FROM imports."{target}"')
                require(unique == count, 'Boundary GEOIDs must be unique')
                if not exists:
                    execute(pg, f'ALTER TABLE imports."{stage}" RENAME TO "{table}"')
                execute(pg, f'''CREATE OR REPLACE VIEW admin.{kind} AS
                    SELECT geoid::text, name::text, statefp::text, geom FROM imports."{table}"''')
                register_import(pg, digest, 'admin_' + kind, {
                    'database': {'vector_table': 'imports.' + table, 'raster_table': None},
                    'role': 'reference_boundary', 'source_file': 'admin-boundaries/' + filename,
                    'source_crs': source_crs, 'feature_count': count, 'target_srid': 3071,
                    'null_geometry_geoids': missing_geometry, 'drawable_features': valid,
                    'processing': 'make_valid; reproject to EPSG:3071; preserve source attributes',
                })
                execute(pg, 'COMMIT')
            except Exception:
                execute(pg, 'ROLLBACK')
                if not exists:
                    execute(pg, f'DROP TABLE IF EXISTS imports."{stage}"')
                raise
            print(json.dumps({'layer': kind, 'count': count, 'table': 'imports.' + table,
                              'version': digest, 'status': 'reused' if exists else 'imported'}))
    finally:
        execute(pg, 'SELECT pg_advisory_unlock(3071, 72056)')


if __name__ == '__main__':
    run()
