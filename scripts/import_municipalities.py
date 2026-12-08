"""Import Wisconsin cities, towns and villages (minor civil divisions) as reference boundaries.

Run: docker compose run --rm gis python /scripts/import_municipalities.py

Only identifying attributes are imported; the source CONTACT column (staff e-mail
addresses) is deliberately left out. Reference cartography and analysis-area
selection only; never an overlay input.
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
FILENAME = 'WI_Municipalboundaries_Fall_2025.geojson'
PATH = Path('/source/admin-boundaries') / FILENAME
FIELDS = ['GEOID', 'MCD_NAME', 'CTV', 'CNTY_FIPS', 'CNTY_NAME']
KINDS = {'C': 'city', 'T': 'town', 'V': 'village'}


def run():
    require(PATH.is_file(), f'Missing source: {FILENAME}')
    source = ogr.Open(str(PATH))
    require(source is not None and source.GetLayerCount() == 1, 'Expected one vector layer')
    layer = source.GetLayer(0)
    require(layer.GetSpatialRef() is not None, 'Source CRS is required')
    source_crs = layer.GetSpatialRef().ExportToWkt()
    require(set(FIELDS) <= {f.GetName() for f in layer.schema}, 'Required municipal attributes missing')
    rows = [(f.GetField('GEOID'), f.GetField('CTV'), f.GetGeometryRef() is not None) for f in layer]
    source = None
    count = len(rows)
    require(count > 0, 'Empty municipal source')
    require(len({r[0] for r in rows}) == count, 'Municipal GEOIDs must be unique')
    require(all(r[1] in KINDS for r in rows), 'CTV must be C, T or V')
    require(all(r[2] for r in rows), 'Every municipality needs a geometry')

    pg = ogr.Open('PG:', update=1)
    require(pg is not None, 'PostGIS connection failed')
    ensure_registry(pg)
    execute(pg, 'CREATE SCHEMA IF NOT EXISTS admin')
    execute(pg, 'SELECT pg_advisory_lock(3071, 72056)')
    try:
        digest = hashlib.sha256(PATH.read_bytes() + b'municipalities-v1:EPSG3071:makevalid').hexdigest()
        table = f'admin_municipalities_{digest[:16]}'
        exists = scalar(pg, f"SELECT to_regclass('imports.{table}') IS NOT NULL")
        stage = 'municipal_stage_' + uuid.uuid4().hex[:12]
        if not exists:
            loaded = gdal.VectorTranslate('PG:', str(PATH), format='PostgreSQL', layerName=stage,
                dstSRS='EPSG:3071', geometryType='PROMOTE_TO_MULTI', makeValid=True, selectFields=FIELDS,
                layerCreationOptions=['SCHEMA=imports', 'GEOMETRY_NAME=geom', 'SPATIAL_INDEX=GIST'])
            require(loaded is not None, 'Municipal import failed')
            loaded = None
        target = table if exists else stage
        try:
            execute(pg, 'BEGIN')
            valid = scalar(pg, f'''SELECT count(*) FROM imports."{target}"
                WHERE geom IS NOT NULL AND NOT ST_IsEmpty(geom) AND ST_IsValid(geom)
                AND ST_SRID(geom)=3071 AND GeometryType(geom) = 'MULTIPOLYGON\'''')
            require(valid == count, f'Municipal geometry validation failed: {valid} of {count} valid')
            if not exists:
                execute(pg, f'ALTER TABLE imports."{stage}" RENAME TO "{table}"')
            execute(pg, f'''CREATE OR REPLACE VIEW admin.municipalities AS
                SELECT geoid::text, mcd_name::text AS name,
                       CASE ctv WHEN 'C' THEN 'city' WHEN 'T' THEN 'town' ELSE 'village' END AS kind,
                       cnty_fips::text AS county_geoid, cnty_name::text AS county, geom
                FROM imports."{table}"''')
            register_import(pg, digest, 'admin_municipalities', {
                'database': {'vector_table': 'imports.' + table, 'raster_table': None},
                'role': 'reference_boundary', 'source_file': 'admin-boundaries/' + FILENAME,
                'source_crs': source_crs, 'feature_count': count, 'target_srid': 3071,
                'fields': FIELDS, 'excluded_fields': ['CONTACT (personal e-mail addresses)'],
                'processing': 'make_valid; reproject to EPSG:3071; identifying attributes only',
            })
            execute(pg, 'COMMIT')
        except Exception:
            execute(pg, 'ROLLBACK')
            if not exists:
                execute(pg, f'DROP TABLE IF EXISTS imports."{stage}"')
            raise
        print(json.dumps({'layer': 'municipalities', 'count': count, 'table': 'imports.' + table,
                          'version': digest, 'status': 'reused' if exists else 'imported'}))
    finally:
        execute(pg, 'SELECT pg_advisory_unlock(3071, 72056)')


if __name__ == '__main__':
    run()
