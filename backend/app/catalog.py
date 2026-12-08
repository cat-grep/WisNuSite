"""Layer catalog: imported datasets plus derived layers, with fields and attributes."""
import csv
import json
import logging
import os
import re
import threading
from pathlib import Path, PureWindowsPath

from fastapi import HTTPException
import numpy as np
import psycopg
from psycopg import sql

from . import grid
from .db import connect, database

log = logging.getLogger(__name__)
NUMBER_TYPES = {'smallint', 'integer', 'bigint', 'real', 'double precision', 'numeric'}
TEXT_TYPES = {'text', 'character varying', 'character'}
GEOMETRY_KIND = {'POINT': 'point', 'MULTIPOINT': 'point', 'LINESTRING': 'line', 'MULTILINESTRING': 'line',
                 'POLYGON': 'polygon', 'MULTIPOLYGON': 'polygon'}
PUBLIC_COLUMNS = ('layer_id', 'kind', 'name', 'publisher', 'source_url', 'version_id', 'vector_table', 'raster_table',
                  'geometry_type', 'feature_count', 'raster_semantics', 'unit', 'stats', 'lineage',
                  'source_layer_id', 'created_at')
METADATA_FILE = Path(os.environ.get('LAYER_METADATA_FILE', '/config/catalog/layer_metadata.csv'))
METADATA_FIELDS = ('publisher', 'source_product', 'source_url', 'data_year', 'description', 'preprocessing',
                   'limitations', 'reference')
# A prepared layer is documented by the dataset it started from.
ORIGIN_METADATA = "LEFT JOIN app.layer_metadata m ON m.layer_id = coalesce(l.lineage->0->>'source_layer_id', l.layer_id)"
_metadata = {'loaded': None, 'lock': threading.Lock()}


def table_identifier(qualified):
    schema, table = grid.split_table(qualified)
    return sql.Identifier(schema, table)


def _report(record, dataset_id=None):
    # Single-dataset imports record only the run; their report sits in the run directory.
    path = record.get('report') or (dataset_id and record.get('run_id') and f'/work/{dataset_id}/{record["run_id"]}/report.json')
    try:
        return json.loads(Path(path).read_text(encoding='utf-8')) if path else {}
    except (OSError, ValueError):
        return {}


def sync():
    """Point each imported dataset at its newest registered version, adding new datasets. Idempotent.

    A re-import (changed files or a renamed row with a pinned Dataset ID) moves the catalog entry to
    the new tables and name. The old tables stay: stored runs keep reading the tables they froze, and
    prepared layers made from the old version are flagged on their Information card.
    """
    with connect() as connection:
        known = {row['layer_id']: row['version_id'] for row in connection.execute(
            "SELECT layer_id, version_id FROM app.layers WHERE kind = 'dataset'")}
        rows = connection.execute("""
            SELECT DISTINCT ON (dataset_id) dataset_id, fingerprint, record
            FROM imports.dataset_registry WHERE dataset_id NOT LIKE 'admin\\_%'
            ORDER BY dataset_id, created_at DESC""").fetchall()
        for row in rows:
            if known.get(row['dataset_id']) == row['fingerprint']:
                continue
            database_record = row['record'].get('database', {})
            vector, raster = database_record.get('vector_table'), database_record.get('raster_table')
            exists = connection.execute('SELECT to_regclass(%s) IS NOT NULL AS v, to_regclass(%s) IS NOT NULL AS r',
                                        (vector, raster)).fetchone()
            vector, raster = (vector if exists['v'] else None), (raster if exists['r'] else None)
            if not vector and not raster:
                continue
            report = _report(row['record'], row['dataset_id'])
            entry = (report.get('config') or {}).get('catalog') or row['record'].get('config', {}).get('catalog') or {}
            geometry_type = count = None
            if vector:
                schema, table = grid.split_table(vector)
                found = connection.execute('SELECT type FROM geometry_columns WHERE f_table_schema = %s AND f_table_name = %s',
                                           (schema, table)).fetchone()
                geometry_type = GEOMETRY_KIND.get(found['type']) if found else None
                if geometry_type is None:  # generic GEOMETRY column: use the dominant feature type
                    dominant = connection.execute(sql.SQL(
                        'SELECT upper(GeometryType(geom)) AS t FROM {} WHERE geom IS NOT NULL '
                        'GROUP BY 1 ORDER BY count(*) DESC LIMIT 1').format(table_identifier(vector))).fetchone()
                    geometry_type = GEOMETRY_KIND.get(dominant['t']) if dominant else None
                count =connection.execute(sql.SQL('SELECT count(*) AS n FROM {}').format(table_identifier(vector))).fetchone()['n']
            semantics, stats = None, None
            if raster:
                # Vector-derived presence rasters are 0/1 by construction; source rasters are inspected.
                if report.get('rasterization'):
                    semantics = 'mask'
                else:
                    try:
                        semantics, stats = grid.classify_raster(raster)
                    except grid.GridError as error:
                        log.warning('Skipping %s: %s', row['dataset_id'], error)
                        continue
            connection.execute("""
                INSERT INTO app.layers (layer_id, kind, name, publisher, source_url, version_id, vector_table, raster_table,
                                        geometry_type, feature_count, raster_semantics, stats)
                VALUES (%s, 'dataset', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (layer_id) DO UPDATE SET
                    name = EXCLUDED.name, publisher = EXCLUDED.publisher, source_url = EXCLUDED.source_url,
                    version_id = EXCLUDED.version_id, vector_table = EXCLUDED.vector_table,
                    raster_table = EXCLUDED.raster_table, geometry_type = EXCLUDED.geometry_type,
                    feature_count = EXCLUDED.feature_count, raster_semantics = EXCLUDED.raster_semantics,
                    stats = EXCLUDED.stats
                WHERE app.layers.kind = 'dataset'""",
                (row['dataset_id'], (entry.get('Dataset Name') or row['dataset_id']).strip(), entry.get('Publisher') or None,
                 entry.get('Data Source (URL)') or None, row['fingerprint'], vector, raster, geometry_type, count,
                 semantics, json.dumps(stats) if stats else None))
            connection.commit()


def load_metadata():
    """Replace app.layer_metadata with the metadata file's rows when the file changed since the last load.

    A file that cannot be read keeps the previous rows, so a half-edited file never blanks the catalog.
    """
    try:
        stat = METADATA_FILE.stat()
    except OSError:
        return
    key = (stat.st_mtime_ns, stat.st_size)
    if key == _metadata['loaded']:
        return
    with _metadata['lock']:
        if key == _metadata['loaded']:
            return
        try:
            with METADATA_FILE.open(encoding='utf-8-sig', newline='') as file:
                reader = csv.DictReader(file)
                rows = list(reader)
                missing = {'layer_id', *METADATA_FIELDS} - set(reader.fieldnames or ())
        except UnicodeDecodeError:
            log.warning('%s is not UTF-8; save it as "CSV UTF-8". Previous metadata kept.', METADATA_FILE.name)
            return
        except (OSError, csv.Error) as error:
            log.warning('Layer metadata not loaded: %s', error)
            return
        if missing:
            log.warning('%s lacks columns %s; previous metadata kept.', METADATA_FILE.name, ', '.join(sorted(missing)))
            return
        records = {}
        for row in rows:
            layer_id = (row['layer_id'] or '').strip()
            if layer_id:
                records[layer_id] = [(row[field] or '').strip() or None for field in METADATA_FIELDS]
        try:
            with connect() as connection, connection.transaction():
                connection.execute('DELETE FROM app.layer_metadata')
                with connection.cursor() as cursor:
                    cursor.executemany(f"""
                        INSERT INTO app.layer_metadata (layer_id, {', '.join(METADATA_FIELDS)})
                        VALUES ({', '.join(['%s'] * (len(METADATA_FIELDS) + 1))})""",
                        [(layer_id, *values) for layer_id, values in records.items()])
        except psycopg.Error as error:
            log.warning('Layer metadata not stored: %s', error)
            return
        _metadata['loaded'] = key
        log.info('Loaded metadata for %d datasets from %s', len(records), METADATA_FILE.name)


def documented(row):
    """A catalog row with the curated publisher and source in place of the import-time copies."""
    return {**row, 'publisher': row['m_publisher'] or row['publisher'], 'source_url': row['m_source_url'] or row['source_url']}


def public(row):
    layer = {key: row[key] for key in PUBLIC_COLUMNS}
    layer['created_at'] = row['created_at'].isoformat()
    layer['has_vector'], layer['has_raster'] = bool(row['vector_table']), bool(row['raster_table'])
    layer['overlay_ready'] = row['raster_semantics'] == 'mask'
    return layer


def list_layers(query=None, kind=None):
    load_metadata()
    with database() as connection:
        rows = connection.execute(f"""
            SELECT l.*, m.publisher AS m_publisher, m.source_url AS m_source_url FROM app.layers l {ORIGIN_METADATA}
            WHERE (%(q)s::text IS NULL OR l.name ILIKE '%%' || %(q)s || '%%'
                   OR coalesce(m.publisher, l.publisher, '') ILIKE '%%' || %(q)s || '%%')
              AND (%(kind)s::text IS NULL OR l.kind = %(kind)s)
            ORDER BY l.kind, l.name""", {'q': query or None, 'kind': kind}).fetchall()
    return [public(documented(row)) for row in rows]


def get_row(layer_id, connection=None):
    def fetch(c):
        return c.execute('SELECT * FROM app.layers WHERE layer_id = %s', (layer_id,)).fetchone()
    if connection is not None:
        row = fetch(connection)
    else:
        with database() as c:
            row = fetch(c)
    if not row:
        raise HTTPException(status_code=404, detail=f'Unknown layer: {layer_id}')
    return row


def fields(row, connection):
    if not row['vector_table']:
        return [{'name': 'pixel_value', 'type': 'number'}]
    schema, table = grid.split_table(row['vector_table'])
    columns = connection.execute("""
        SELECT column_name, data_type FROM information_schema.columns
        WHERE table_schema = %s AND table_name = %s AND udt_name <> 'geometry' ORDER BY ordinal_position""",
        (schema, table)).fetchall()
    kinds = [(c['column_name'], 'number' if c['data_type'] in NUMBER_TYPES else 'text' if c['data_type'] in TEXT_TYPES
              else 'date' if 'time' in c['data_type'] or c['data_type'] == 'date' else 'other') for c in columns]
    return [{'name': name, 'type': kind} for name, kind in kinds]


def detail(layer_id):
    load_metadata()
    with database() as connection:
        row = get_row(layer_id, connection)
        metadata = connection.execute(f"""
            SELECT m.publisher AS m_publisher, m.source_url AS m_source_url FROM app.layers l {ORIGIN_METADATA}
            WHERE l.layer_id = %s""", (layer_id,)).fetchone()
        layer = public(documented({**row, **metadata}))
        layer['fields'] = fields(row, connection)
    return layer


def _crs(wkt):
    """'NAD83(HARN) / Wisconsin Transverse Mercator (EPSG:3071)' from a WKT string."""
    name = re.match(r'\s*\w+\["([^"]+)"', wkt or '')
    code = re.search(r'AUTHORITY\["EPSG","(\d+)"\]\]\s*$', wkt or '')  # the CRS's own code, not a unit's
    if not name:
        return None
    return name[1] + (f' (EPSG:{code[1]})' if code else '')


def _source(text):
    """The dictionary's source field may be a URL, a name, or 'Name - URL'."""
    url = re.search(r'https?://\S+', text or '')
    return {'text': text, 'url': url[0] if url else None} if text else None


def import_summary(report):
    """What the import recorded about a dataset's files; local paths are reduced to file names."""
    if not report:
        return None
    config, source = report.get('config') or {}, report.get('source') or {}
    files = []
    for kind in ('vector', 'raster'):
        name, found = config.get(kind), source.get(kind)
        if not name or not found:
            continue
        entry = {'kind': kind, 'file': PureWindowsPath(name).name, 'crs': _crs(found.get('crs'))}
        if kind == 'vector':
            entry.update(features=found.get('count'), invalid=found.get('invalid'), empty=found.get('empty'))
        else:
            transform = found.get('transform') or []
            metres = not (found.get('crs') or 'GEOGCS').lstrip().startswith(('GEOGCS', 'GEOGCRS'))  # degrees otherwise
            entry.update(cell_size=abs(transform[1]) if metres and len(transform) > 1 else None,
                         pixel_type=found.get('pixel_type'))
        files.append(entry)
    rasterization = report.get('rasterization')
    return {'imported_at': report.get('finished_at') or report.get('started_at'), 'files': files,
            'grid': {'srid': config.get('target_srid'), 'cell_size_m': config.get('resolution'),
                     'resampling': config.get('resampling') if config.get('raster') else None},
            'rasterization': rasterization and {'all_touched': rasterization.get('all_touched'),
                                                'meaning': rasterization.get('meaning')},
            'notes': report.get('warnings') or []}


def describe(row, current, report, metadata=None, note=None):
    """Information card content: the layer, the dataset it started from and each preparation step.

    current maps layer_id to the present catalog row of the origin and of every step's source, so a
    step whose source was re-imported or deleted since it ran can be flagged. metadata is the origin's
    curated documentation and note the user's note on this layer, when there are any.
    """
    layer = public(row)
    layer['note'] = note and {'text': note['note'], 'updated_at': note['updated_at'].isoformat()}
    steps = layer.pop('lineage') or []
    origin_id = steps[0]['source_layer_id'] if steps else row['layer_id']
    origin = current.get(origin_id)
    keep = ('tool', 'label', 'params', 'stats', 'created_at', 'source_layer_id', 'source_name')
    out = []
    for step in steps:
        source = current.get(step['source_layer_id'])
        out.append({**{key: step.get(key) for key in keep}, 'source_available': source is not None,
                    'source_changed': source is not None and source['version_id'] != step.get('source_version')})
    fallback = origin or row  # a prepared layer keeps a copy of its origin's publisher and source
    metadata = metadata or {}
    documentation = {key: metadata.get(key) for key in METADATA_FIELDS if key not in ('publisher', 'source_url')}
    return {'layer': layer, 'steps': out, 'origin': {
        'layer_id': origin_id, 'available': origin is not None,
        'name': origin['name'] if origin else steps[0].get('source_name'),
        'publisher': metadata.get('publisher') or fallback['publisher'],
        'source': _source(metadata.get('source_url') or fallback['source_url']),
        'version_id': origin['version_id'] if origin else steps[0].get('source_version'),
        'documentation': documentation if any(documentation.values()) else None,
        'import': import_summary(report)}}


def info(layer_id):
    load_metadata()
    with database() as connection:
        row = get_row(layer_id, connection)
        steps = row['lineage'] or []
        origin_id = steps[0]['source_layer_id'] if steps else layer_id
        ids = list({origin_id, *(step['source_layer_id'] for step in steps)})
        current = {r['layer_id']: r for r in connection.execute(
            'SELECT layer_id, kind, name, publisher, source_url, version_id FROM app.layers WHERE layer_id = ANY(%s)', (ids,))}
        origin, report = current.get(origin_id), None
        if origin and origin['kind'] == 'dataset':
            found = connection.execute("""
                SELECT record FROM imports.dataset_registry WHERE dataset_id = %s AND fingerprint = %s
                ORDER BY created_at DESC LIMIT 1""", (origin_id, origin['version_id'])).fetchone()
            report = _report(found['record'], origin_id) if found else None
        metadata = connection.execute('SELECT * FROM app.layer_metadata WHERE layer_id = %s', (origin_id,)).fetchone()
        note = connection.execute('SELECT note, updated_at FROM app.layer_notes WHERE layer_id = %s', (layer_id,)).fetchone()
    return describe(row, current, report, metadata, note)


def set_note(layer_id, text):
    """Save, replace or (when blank) remove the note on a catalog layer."""
    text = (text or '').strip()
    with database(read_only=False) as connection, connection.transaction():
        get_row(layer_id, connection)
        if not text:
            connection.execute('DELETE FROM app.layer_notes WHERE layer_id = %s', (layer_id,))
            return {'layer_id': layer_id, 'note': None}
        saved = connection.execute("""
            INSERT INTO app.layer_notes (layer_id, note) VALUES (%s, %s)
            ON CONFLICT (layer_id) DO UPDATE SET note = EXCLUDED.note, updated_at = now()
            RETURNING note, updated_at""", (layer_id, text)).fetchone()
    return {'layer_id': layer_id, 'note': {'text': saved['note'], 'updated_at': saved['updated_at'].isoformat()}}


def _jsonable(value):
    return value if value is None or isinstance(value, (int, float, str, bool)) else str(value)


def features(layer_id, limit, offset):
    with database() as connection:
        row = get_row(layer_id, connection)
        if not row['vector_table']:
            raise HTTPException(status_code=400, detail='Raster layers do not have feature tables')
        names = [f['name'] for f in fields(row, connection)]
        query = sql.SQL('SELECT {} FROM {} ORDER BY 1 LIMIT %s OFFSET %s').format(
            sql.SQL(', ').join(map(sql.Identifier, names)), table_identifier(row['vector_table']))
        records = connection.execute(query, (limit, offset)).fetchall()
    return {'total': row['feature_count'], 'limit': limit, 'offset': offset, 'columns': names,
            'rows': [[_jsonable(record[n]) for n in names] for record in records]}


def identify(layer_id, lon, lat, tolerance):
    """Features near a clicked point, or the raster value of the clicked cell."""
    point = sql.SQL('ST_Transform(ST_SetSRID(ST_Point(%(lon)s, %(lat)s), 4326), 3071)')
    params = {'lon': lon, 'lat': lat, 'tol': tolerance}
    with database() as connection:
        row = get_row(layer_id, connection)
        if row['vector_table']:
            names = [f['name'] for f in fields(row, connection)]
            query = sql.SQL('SELECT {cols} FROM {table} WHERE ST_DWithin(geom, {pt}, %(tol)s) '
                            'ORDER BY ST_Distance(geom, {pt}) LIMIT 5').format(
                cols=sql.SQL(', ').join(map(sql.Identifier, names)), table=table_identifier(row['vector_table']), pt=point)
            found = connection.execute(query, params).fetchall()
            return {'layer_id': layer_id, 'kind': 'features',
                    'features': [{n: _jsonable(f[n]) for n in names} for f in found]}
        query = sql.SQL('SELECT ST_Value(rast, 1, {pt}) AS value FROM {table} WHERE ST_Intersects(rast, {pt}) LIMIT 1').format(
            pt=point, table=table_identifier(row['raster_table']))
        value = connection.execute(query, params).fetchone()
        return {'layer_id': layer_id, 'kind': 'cell', 'semantics': row['raster_semantics'], 'unit': row['unit'],
                'value': None if not value or value['value'] is None else float(value['value'])}


def cell_contents(layer_ids, lon, lat):
    """What each layer holds in the 100 m grid cell under a clicked point.

    Layers that overlay reads as a raster (0/1 masks, value rasters) report that cell's
    value; features-only and presence-only layers report whether any feature touches
    the cell. States: present, absent, nodata, or value (with the number).
    """
    index = grid.cell_index(lon, lat)
    if index is None:
        return {'cell': None, 'layers': []}
    r, c = index
    x0, y1 = grid.TRANSFORM[0] + c * grid.CELL, grid.TRANSFORM[3] - r * grid.CELL
    x1, y0 = x0 + grid.CELL, y1 - grid.CELL
    center = grid.osr.CoordinateTransformation(grid.srs(), grid.srs(4326)).TransformPoint((x0 + x1) / 2, (y0 + y1) / 2)
    params = {'x': (x0 + x1) / 2, 'y': (y0 + y1) / 2, 'x0': x0, 'y0': y0, 'x1': x1, 'y1': y1}
    point = sql.SQL('ST_SetSRID(ST_Point(%(x)s, %(y)s), 3071)')
    envelope = sql.SQL('ST_MakeEnvelope(%(x0)s, %(y0)s, %(x1)s, %(y1)s, 3071)')
    layers = []
    with database() as connection:
        for layer_id in layer_ids:
            row = connection.execute('SELECT * FROM app.layers WHERE layer_id = %s', (layer_id,)).fetchone()
            if not row:
                continue
            entry = {'layer_id': layer_id, 'semantics': row['raster_semantics'], 'unit': row['unit']}
            if row['raster_semantics'] in ('mask', 'values'):
                found = connection.execute(sql.SQL('SELECT ST_Value(rast, 1, {pt}) AS v FROM {t} WHERE ST_Intersects(rast, {pt}) LIMIT 1').format(
                    pt=point, t=table_identifier(row['raster_table'])), params).fetchone()
                value = None if not found or found['v'] is None or found['v'] != found['v'] else float(found['v'])
                if value is None:
                    entry['state'] = 'nodata'
                elif row['raster_semantics'] == 'mask':
                    entry['state'] = 'present' if value == 1 else 'absent'
                else:
                    entry.update(state='value', value=value)
            elif row['vector_table']:
                hit = connection.execute(sql.SQL('SELECT EXISTS (SELECT 1 FROM {t} WHERE geom && {e} AND ST_Intersects(geom, {e})) AS hit').format(
                    t=table_identifier(row['vector_table']), e=envelope), params).fetchone()['hit']
                entry['state'] = 'present' if hit else 'absent'
            else:  # presence-only raster without features: NoData means "not recorded here"
                found = connection.execute(sql.SQL('SELECT ST_Value(rast, 1, {pt}) AS v FROM {t} WHERE ST_Intersects(rast, {pt}) LIMIT 1').format(
                    pt=point, t=table_identifier(row['raster_table'])), params).fetchone()
                entry['state'] = 'present' if found and found['v'] == 1 else 'absent'
            layers.append(entry)
    return {'cell': {'row': r, 'column': c, 'lon': center[0], 'lat': center[1]}, 'layers': layers}


def extent(layer_id):
    """WGS84 bounds of a layer's features, or of its 1-cells for raster-only layers."""
    with database() as connection:
        row = get_row(layer_id, connection)
        if row['vector_table']:
            box = connection.execute(sql.SQL(
                'SELECT ST_XMin(e) AS w, ST_YMin(e) AS s, ST_XMax(e) AS e, ST_YMax(e) AS n FROM '
                '(SELECT ST_Transform(ST_SetSRID(ST_Extent(geom)::geometry, 3071), 4326) AS e FROM {}) t').format(
                table_identifier(row['vector_table']))).fetchone()
            return {'bbox': None if box['w'] is None else [box['w'], box['s'], box['e'], box['n']]}
    if row['raster_semantics'] == 'values':
        values = grid.read_values(row['raster_table'])
        present = np.isfinite(values)
    else:
        present = grid.read_mask(row['raster_table']) == 1
    bounds = grid.mask_bounds_3857(present)
    if bounds is None:
        return {'bbox': None}
    transform = grid.osr.CoordinateTransformation(grid.srs(3857), grid.srs(4326))
    (w, s, _), (e, n, _) = transform.TransformPoint(bounds[0], bounds[1]), transform.TransformPoint(bounds[2], bounds[3])
    return {'bbox': [w, s, e, n]}


def delete_derived(layer_id):
    """Permanently delete a prepared layer and every layer prepared from it, with their tables.

    Refused while a run reads any of them (cell explanations use the input rasters), while the
    current version of a saved scenario includes one, or while a preparation job uses one.
    """
    with database(read_only=False) as connection, connection.transaction():
        row = connection.execute('SELECT kind FROM app.layers WHERE layer_id = %s FOR UPDATE', (layer_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail='Unknown layer')
        if row['kind'] != 'derived':
            raise HTTPException(status_code=422, detail='Imported datasets cannot be deleted here.')
        layers = connection.execute("""
            WITH RECURSIVE tree AS (
                SELECT layer_id FROM app.layers WHERE layer_id = %s
                UNION SELECT l.layer_id FROM app.layers l JOIN tree t ON l.source_layer_id = t.layer_id)
            SELECT l.layer_id, l.name, l.vector_table, l.raster_table FROM app.layers l JOIN tree USING (layer_id)""",
            (layer_id,)).fetchall()
        ids = [layer['layer_id'] for layer in layers]
        runs = [r['run_number'] for r in connection.execute("""
            SELECT run_number FROM app.runs WHERE EXISTS (
                SELECT 1 FROM jsonb_array_elements(inputs) i WHERE i->>'layer_id' = ANY(%s))
            ORDER BY run_number""", (ids,))]
        if runs:
            listed = ', '.join(f'Run {n:02d}' for n in runs[:5]) + (' …' if len(runs) > 5 else '')
            raise HTTPException(status_code=409, detail=f'Used by {listed}. Delete those runs first.')
        scenarios = [r['name'] for r in connection.execute("""
            SELECT s.name FROM app.scenarios s
            JOIN app.scenario_versions v ON v.scenario_id = s.scenario_id AND v.version = s.current_version
            WHERE s.deleted_at IS NULL AND EXISTS (
                SELECT 1 FROM jsonb_array_elements(v.spec->'layers') x WHERE x->>'layer_id' = ANY(%s))
            ORDER BY s.name""", (ids,))]
        if scenarios:
            listed = ', '.join(f'“{name}”' for name in scenarios[:3]) + (' …' if len(scenarios) > 3 else '')
            raise HTTPException(status_code=409, detail=f'Used in saved scenario {listed}. Remove it there and save first.')
        if connection.execute("""SELECT 1 FROM app.jobs WHERE kind = 'prepare' AND status IN ('queued', 'running')
                                 AND request->>'source_layer_id' = ANY(%s) LIMIT 1""", (ids,)).fetchone():
            raise HTTPException(status_code=409, detail='A preparation step for this layer is still running.')
        connection.execute('DELETE FROM app.layers WHERE layer_id = ANY(%s)', (ids,))
        connection.execute('DELETE FROM app.layer_notes WHERE layer_id = ANY(%s)', (ids,))
        for layer in layers:
            for table in (layer['vector_table'], layer['raster_table']):
                if not table:
                    continue
                schema, name = grid.split_table(table)
                if schema != 'derived':
                    raise HTTPException(status_code=500, detail='Unexpected prepared-layer table location')
                connection.execute(sql.SQL('DROP TABLE IF EXISTS {}.{}').format(sql.Identifier(schema), sql.Identifier(name)))
    return {'deleted': ids}
