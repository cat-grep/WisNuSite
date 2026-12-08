"""Preparation tools. Each run creates a new, immutable derived layer and never edits its source.

Threshold keeps matching features (vector) or makes a 0/1 mask (raster); Buffer grows
vector features, or grows a 0/1 mask by distance; Rasterize burns features onto the
grid; Polygon to point turns polygon features into one point each.
"""
import json
import uuid
from datetime import datetime, timezone
from typing import Annotated, Literal, Union

import numpy as np
from fastapi import HTTPException
from psycopg import sql
from pydantic import BaseModel, Field

from . import catalog, grid, jobs
from .db import connect, database
from .jobs import JobError

METERS = {'m': 1.0, 'km': 1000.0, 'mi': 1609.344}
OPERATORS = {'>': np.greater, '>=': np.greater_equal, '<': np.less, '<=': np.less_equal, '=': np.equal, '!=': np.not_equal}
SQL_OPERATORS = {'>': '>', '>=': '>=', '<': '<', '<=': '<=', '=': '=', '!=': '<>'}
SYMBOLS = {'>=': '≥', '<=': '≤', '!=': '≠'}
Name = Annotated[str, Field(min_length=1, max_length=120)]


class Rule(BaseModel):
    field: Annotated[str, Field(min_length=1, max_length=63)]
    op: Literal['>', '>=', '<', '<=', '=', '!=']
    value: Union[Annotated[float, Field(allow_inf_nan=False)], Annotated[str, Field(max_length=200)]]


# Layers with both features and a 100 m mask can be processed either way; features by default.
Source = Literal['vector', 'raster'] | None


class ThresholdParams(BaseModel):
    logic: Literal['AND', 'OR'] = 'AND'
    rules: Annotated[list[Rule], Field(min_length=1, max_length=10)]
    input: Source = None


class BufferParams(BaseModel):
    """Buffers apply to features only; a raster has no geometry to buffer."""
    distance: Annotated[float, Field(gt=0, allow_inf_nan=False)]
    unit: Literal['m', 'km', 'mi'] = 'km'


class RasterizeParams(BaseModel):
    all_touched: bool = False


class PointParams(BaseModel):
    method: Literal['centroid', 'inside'] = 'centroid'


PARAMS = {'threshold': ThresholdParams, 'buffer': BufferParams, 'rasterize': RasterizeParams, 'point': PointParams}
MAX_DISTANCE_M = 100_000


def accepts(tool, row):
    """Which inputs each tool takes. Vector sources are preferred when both exist."""
    raster = row['raster_semantics'] in ('mask', 'values')  # presence-only rasters are not usable inputs
    return {'threshold': bool(row['vector_table']) or raster,
            'buffer': bool(row['vector_table']),
            'rasterize': bool(row['vector_table']),
            'point': bool(row['vector_table']) and row['geometry_type'] == 'polygon'}[tool]


def uses_vector(source, params):
    choice = getattr(params, 'input', None)
    return bool(source['vector_table']) if choice is None else choice == 'vector'


def validate(tool, source, params, connection):
    """Reject invalid requests before a job is queued; returns parsed parameters."""
    if tool not in PARAMS:
        raise HTTPException(status_code=404, detail=f'Unknown tool: {tool}')
    parsed = PARAMS[tool].model_validate(params)
    if not accepts(tool, source):
        raise HTTPException(status_code=422, detail=f'{source["name"]} cannot be used as {tool} input')
    choice = getattr(parsed, 'input', None)
    if choice == 'vector' and not source['vector_table'] or choice == 'raster' and source['raster_semantics'] not in ('mask', 'values'):
        raise HTTPException(status_code=422, detail=f'{source["name"]} has no usable {choice} data')
    if tool == 'threshold':
        available = {f['name']: f['type'] for f in catalog.fields(source if uses_vector(source, parsed) else
                                                                      {**source, 'vector_table': None}, connection)}
        for rule in parsed.rules:
            kind = available.get(rule.field)
            if kind not in ('number', 'text'):
                raise HTTPException(status_code=422, detail=f'Field {rule.field!r} cannot be used in a threshold')
            if kind == 'number' and isinstance(rule.value, str):
                raise HTTPException(status_code=422, detail=f'Field {rule.field!r} needs a numeric value')
            if kind == 'text' and (rule.op not in ('=', '!=')):
                raise HTTPException(status_code=422, detail=f'Text field {rule.field!r} supports only = and ≠')
            if kind == 'text':
                rule.value = str(rule.value)
    if tool == 'buffer' and parsed.distance * METERS[parsed.unit] > MAX_DISTANCE_M:
        raise HTTPException(status_code=422, detail='Buffer distance is limited to 100 km')
    return parsed


def number(value):
    return f'{value:g}' if isinstance(value, float) else str(value)


def label(tool, params):
    if tool == 'threshold':
        return 'Threshold: ' + f' {params.logic} '.join(
            f'{r.field} {SYMBOLS.get(r.op, r.op)} {number(r.value)}' for r in params.rules)
    if tool == 'buffer':
        return f'Buffer: {number(params.distance)} {params.unit}'
    if tool == 'rasterize':
        return 'Rasterize: EPSG:3071 · 100 m · ' + ('All touched' if params.all_touched else 'Cell center')
    return 'Polygon to point: ' + ('point inside each polygon' if params.method == 'inside' else 'centroid')


def default_name(tool, source_name, params):
    """The output name the interface proposes: "<source> · voltage > 115", "<source> · Buffer 2 km", "<source> · 100 m grid"."""
    if tool == 'threshold':
        # The condition, so several thresholds of one layer do not share a name; the browser proposes the same.
        suffix = f' {params.logic} '.join(f"{'value' if r.field == 'pixel_value' else r.field} {SYMBOLS.get(r.op, r.op)} {number(r.value)}"
                                         for r in params.rules)
    else:
        suffix = {'buffer': f'Buffer {number(params.distance)} {params.unit}' if tool == 'buffer' else '',
                  'rasterize': '100 m grid', 'point': 'Points'}[tool]
    return f'{source_name} · {suffix}'[:120]


def submit(tool, source_id, name, raw_params, idempotency_key=None):
    """Validate and queue one preparation job; the HTTP route and the assistant's server tools share this path.

    name None uses default_name. Returns the job record.
    """
    with database() as connection:
        source = catalog.get_row(source_id, connection)
        params = validate(tool, source, raw_params, connection)
    name = name or default_name(tool, source['name'], params)
    request = {'tool': tool, 'source_layer_id': source_id, 'name': name, 'params': params.model_dump()}
    return jobs.submit('prepare', request, lambda context: run(context, tool, source_id, name, request['params']), idempotency_key)


def run(context, tool, source_id, name, raw_params):
    with connect() as connection:
        source = catalog.get_row(source_id, connection)
        params = validate(tool, source, raw_params, connection)
    layer_id = 'x_' + uuid.uuid4().hex[:12]
    context.progress(0.05, f'{label(tool, params)} on {source["name"]}')
    output = {'vector_table': None, 'raster_table': None, 'geometry_type': None, 'feature_count': None,
              'raster_semantics': None, 'unit': None, 'stats': {}}
    step = globals()['_' + tool]
    step(context, source, params, layer_id, output)
    context.check()
    operation = {'tool': tool, 'label': label(tool, params), 'params': params.model_dump(),
                 'source_layer_id': source_id, 'source_name': source['name'], 'source_version': source['version_id'],
                 'stats': output['stats'], 'created_at': datetime.now(timezone.utc).isoformat()}
    with connect() as connection:
        connection.execute("""
            INSERT INTO app.layers (layer_id, kind, name, publisher, source_url, version_id, vector_table, raster_table,
                                    geometry_type, feature_count, raster_semantics, unit, stats, lineage, source_layer_id)
            VALUES (%s, 'derived', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            (layer_id, name, source['publisher'], source['source_url'], layer_id, output['vector_table'],
             output['raster_table'], output['geometry_type'], output['feature_count'], output['raster_semantics'],
             output['unit'], json.dumps(output['stats']), json.dumps(source['lineage'] + [operation]), source_id))
    return {'layer': catalog.public(catalog.get_row(layer_id)), 'label': operation['label'], 'stats': output['stats']}


def _create_vector(select, layer_id, output, geometry_type):
    table = f'{layer_id}_v'
    with connect() as connection, connection.transaction():
        connection.execute(sql.SQL('CREATE TABLE derived.{} AS ').format(sql.Identifier(table)) + select[0], select[1])
        connection.execute(sql.SQL('CREATE INDEX ON derived.{} USING gist (geom)').format(sql.Identifier(table)))
        count = connection.execute(sql.SQL('SELECT count(*) AS n FROM derived.{}').format(sql.Identifier(table))).fetchone()['n']
    output.update(vector_table=f'derived.{table}', geometry_type=geometry_type, feature_count=count)
    return count


def _write_mask(context, mask, layer_id, output):
    context.progress(0.7, 'Storing mask in PostGIS')
    try:
        output['raster_table'] = grid.write_raster('derived', f'{layer_id}_r', [mask], nodata=grid.NODATA_MASK,
                                                   cancelled=context.cancelled)
    except InterruptedError:
        context.check()
    output['raster_semantics'] = 'mask'
    valid = mask != grid.NODATA_MASK
    output['stats'].update(ones=int((mask == 1).sum()), valid=int(valid.sum()), nodata=int((~valid).sum()))


def _threshold(context, source, params, layer_id, output):
    if uses_vector(source, params):
        joiner = sql.SQL(f' {params.logic} ')
        conditions = [sql.SQL('{} {} %s').format(sql.Identifier(r.field), sql.SQL(SQL_OPERATORS[r.op])) for r in params.rules]
        where, values = joiner.join(conditions), [r.value for r in params.rules]
        table = catalog.table_identifier(source['vector_table'])
        with connect() as connection:
            nulls = connection.execute(sql.SQL('SELECT count(*) AS n FROM {} WHERE {}').format(
                table, sql.SQL(' OR ').join(sql.SQL('{} IS NULL').format(sql.Identifier(r.field)) for r in params.rules))).fetchone()['n']
        context.progress(0.3, 'Filtering features')
        matched = _create_vector((sql.SQL('SELECT * FROM {} WHERE ').format(table) + where, values),
                                 layer_id, output, source['geometry_type'])
        # Missing attribute values never match; report them instead of guessing.
        output['stats'].update(matched=matched, missing_values=nulls, total=source['feature_count'])
        return
    context.progress(0.2, 'Reading raster')
    values = grid.read_values(source['raster_table'])
    if any(r.field != 'pixel_value' or isinstance(r.value, str) for r in params.rules):
        raise JobError('Raster thresholds use numeric pixel_value conditions')
    results = [OPERATORS[r.op](values, r.value) for r in params.rules]
    matched = np.logical_and.reduce(results) if params.logic == 'AND' else np.logical_or.reduce(results)
    mask = np.where(np.isfinite(values), matched, grid.NODATA_MASK).astype(np.uint8)
    _write_mask(context, mask, layer_id, output)


def _buffer(context, source, params, layer_id, output):
    distance = params.distance * METERS[params.unit]
    with connect() as connection:
        names = [f['name'] for f in catalog.fields(source, connection)]
    columns = sql.SQL(', ').join(map(sql.Identifier, names))
    # GEOS sometimes leaves false holes when it buffers a line by a large distance: a 274 m road loop buffered by
    # 5 mi, and an 8 km road buffered by 1 mi, missed cells 100 m and 915 m from the road. Lines are therefore
    # buffered in two steps, first to a 0.5 m polygon and then by the rest of the distance; polygon buffers are
    # robust. Points and polygons keep the plain buffer.
    select = sql.SQL(
        'SELECT {}, ST_Multi(CASE WHEN ST_Dimension(geom) = 1 AND %s > 1 THEN ST_Buffer(ST_Buffer(geom, 0.5), %s - 0.5) '
        'ELSE ST_Buffer(geom, %s) END)::geometry(MultiPolygon, 3071) AS geom '
        'FROM {} WHERE geom IS NOT NULL').format(columns, catalog.table_identifier(source['vector_table']))
    context.progress(0.3, 'Buffering features')
    _create_vector((select, [distance, distance, distance]), layer_id, output, 'polygon')
    output['stats'].update(features=output['feature_count'], distance_m=distance)


def _rasterize(context, source, params, layer_id, output):
    context.progress(0.2, 'Burning features onto the grid')
    table = source['vector_table']
    mask = grid.rasterize_sql(f'SELECT geom FROM {table}', all_touched=params.all_touched)
    _write_mask(context, mask, layer_id, output)


def _point(context, source, params, layer_id, output):
    with connect() as connection:
        names = [f['name'] for f in catalog.fields(source, connection)]
    # A centroid can fall outside a concave polygon; "inside" guarantees a point on the polygon.
    function = 'ST_PointOnSurface' if params.method == 'inside' else 'ST_Centroid'
    select = sql.SQL('SELECT {}, ST_Multi({}(geom))::geometry(MultiPoint, 3071) AS geom FROM {} '
                     'WHERE geom IS NOT NULL AND NOT ST_IsEmpty(geom)').format(
        sql.SQL(', ').join(map(sql.Identifier, names)), sql.SQL(function), catalog.table_identifier(source['vector_table']))
    context.progress(0.3, 'Creating points')
    _create_vector((select, []), layer_id, output, 'point')
    output['stats'].update(features=output['feature_count'], method=params.method)
