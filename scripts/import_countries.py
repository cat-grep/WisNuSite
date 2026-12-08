"""Import Natural Earth admin-0 countries as display context around the US.

Run: docker compose run --rm gis python /scripts/import_countries.py

EPSG:3071 is a Wisconsin Transverse Mercator; only a North American extract is
transformed, so far-away geometry is never forced through the projection.
Reference cartography only; never an overlay input.
"""
import hashlib
import json
import uuid
from pathlib import Path

from osgeo import gdal, ogr
from import_boundaries import execute, scalar
from import_layer import ensure_registry, register_import, require

gdal.UseExceptions()
ogr.UseExceptions()
FILENAME = 'ne_10m_admin_0_countries_lakes.zip'
PATH = Path('/source/admin-boundaries') / FILENAME
LAYER = 'ne_10m_admin_0_countries_lakes'
EXTRACT = (-130, 14, -55, 62)  # lon/lat bounds, WGS84
REQUIRED = {'CAN', 'USA', 'MEX'}


def run():
    require(PATH.is_file(), f'Missing source: {FILENAME}')
    source = ogr.Open(f'/vsizip/{PATH}/{LAYER}.shp')
    require(source is not None and source.GetLayerCount() == 1, 'Expected one vector layer')
    layer = source.GetLayer(0)
    require(layer.GetSpatialRef() is not None, 'Source CRS is required')
    source_crs = layer.GetSpatialRef().ExportToWkt()
    require({'ADM0_A3', 'NAME'} <= {f.GetName() for f in layer.schema}, 'Required country attributes missing')
    layer.SetSpatialFilterRect(*EXTRACT)
    codes = sorted(f.GetField('ADM0_A3') for f in layer)
    source = None
    require(REQUIRED <= set(codes), 'Canada, United States, and Mexico must be in the extract')
    require(len(codes) == len(set(codes)), 'Country codes must be unique')

    pg = ogr.Open('PG:', update=1)
    require(pg is not None, 'PostGIS connection failed')
    ensure_registry(pg)
    execute(pg, 'CREATE SCHEMA IF NOT EXISTS admin')
    execute(pg, 'SELECT pg_advisory_lock(3071, 72056)')
    try:
        digest = hashlib.sha256(PATH.read_bytes() + f'countries-v1:EPSG3071:makevalid:{EXTRACT}'.encode()).hexdigest()
        table = f'admin_countries_{digest[:16]}'
        exists = scalar(pg, f"SELECT to_regclass('imports.{table}') IS NOT NULL")
        stage = 'country_stage_' + uuid.uuid4().hex[:12]
        if not exists:
            loaded = gdal.VectorTranslate('PG:', f'/vsizip/{PATH}/{LAYER}.shp', format='PostgreSQL',
                layerName=stage, dstSRS='EPSG:3071', geometryType='PROMOTE_TO_MULTI', makeValid=True,
                spatFilter=EXTRACT, clipSrc=EXTRACT, selectFields=['ADM0_A3', 'NAME', 'ISO_A3'],
                layerCreationOptions=['SCHEMA=imports', 'GEOMETRY_NAME=geom', 'SPATIAL_INDEX=GIST'])
            require(loaded is not None, 'Country import failed')
            loaded = None
        target = table if exists else stage
        try:
            execute(pg, 'BEGIN')
            loaded_codes = json.loads(scalar(pg, f'SELECT coalesce(json_agg(adm0_a3 ORDER BY adm0_a3), \'[]\')::text FROM imports."{target}"'))
            require(sorted(loaded_codes) == codes, f'Country count validation failed: {loaded_codes}')
            valid = scalar(pg, f'''SELECT count(*) FROM imports."{target}"
                WHERE geom IS NOT NULL AND NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
                AND ST_SRID(geom)=3071 AND GeometryType(geom) IN ('POLYGON','MULTIPOLYGON')''')
            require(valid == len(codes), f'Country geometry validation failed: {valid} of {len(codes)} valid')
            if not exists:
                execute(pg, f'ALTER TABLE imports."{stage}" RENAME TO "{table}"')
            execute(pg, f'''CREATE OR REPLACE VIEW admin.countries AS
                SELECT adm0_a3::text AS geoid, name::text, geom FROM imports."{table}"''')
            register_import(pg, digest, 'admin_countries', {
                'database': {'vector_table': 'imports.' + table, 'raster_table': None},
                'role': 'reference_boundary', 'source_file': 'admin-boundaries/' + FILENAME,
                'source': 'Natural Earth 1:10m Admin 0 Countries (lakes cut out), public domain',
                'source_url': 'https://naciscdn.org/naturalearth/10m/cultural/' + FILENAME,
                'source_crs': source_crs, 'feature_count': len(codes), 'target_srid': 3071,
                'extract_wgs84_bounds': EXTRACT, 'countries': codes,
                'processing': 'clip to extract; make_valid; reproject to EPSG:3071',
            })
            execute(pg, 'COMMIT')
        except Exception:
            execute(pg, 'ROLLBACK')
            if not exists:
                execute(pg, f'DROP TABLE IF EXISTS imports."{stage}"')
            raise
        print(json.dumps({'layer': 'countries', 'count': len(codes), 'countries': codes,
                          'table': 'imports.' + table, 'version': digest,
                          'status': 'reused' if exists else 'imported'}))
    finally:
        execute(pg, 'SELECT pg_advisory_unlock(3071, 72056)')


if __name__ == '__main__':
    run()
