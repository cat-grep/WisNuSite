"""Overlay engine: combines prepared 0/1 masks with Exclude and raw weighted Add.

For each in-scope cell c and input layer i with mask b_i (NoData preserved):
    e_i(c) = 1 - b_i(c) if invert_i else b_i(c)           (valid cells only)
    excluded(c) = any Exclude input has e_i(c) = 1
    no_data(c)  = not excluded and any input is NoData at c
    score(c)    = Σ weight_i · e_i(c) over Add inputs, for eligible cells only
A known exclusion takes precedence over missing data. Weights are not normalized.

The stored result is one float32 band: score ≥ 0 for eligible cells, -1 excluded,
-2 insufficient data, NoData (NaN) outside the analysis area.
"""
import json

import numpy as np
from fastapi import HTTPException
from psycopg import sql

from . import catalog, grid, jobs, scenarios
from .db import connect, database
from .jobs import JobError

ALGORITHM = 'overlay-v1'
EXCLUDED, NO_DATA = -1.0, -2.0
STATUS = {'eligible': 1, 'excluded': 2, 'no_data': 3}


def resolve_inputs(spec, connection):
    """Validate that every participating layer is a prepared mask; returns frozen input records."""
    inputs = []
    for layer in spec.overlay_inputs():
        row = catalog.get_row(layer.layer_id, connection)
        if row['raster_semantics'] != 'mask':
            hint = ('Its raster stores absence as NoData; Rasterize its features first.'
                    if row['raster_semantics'] == 'presence' else 'Use Threshold or Rasterize first.')
            raise HTTPException(status_code=422, detail={
                'message': f'{layer.name} is not a prepared 0/1 mask. {hint}', 'layer': layer.id})
        inputs.append({'id': layer.id, 'layer_id': layer.layer_id, 'name': layer.name, 'mode': layer.mode,
                       'weight': layer.weight if layer.mode == 'add' else None, 'invert': layer.invert,
                       'raster_table': row['raster_table'], 'version_id': row['version_id']})
    if not inputs:
        raise HTTPException(status_code=422, detail='Include at least one Exclude or Add layer before running overlay.')
    return inputs


def combine(masks, inputs, scope):
    """Pure calculation on arrays; returns the encoded result band. Used by jobs and tests."""
    excluded = np.zeros(scope.shape, bool)
    missing = np.zeros(scope.shape, bool)
    score = np.zeros(scope.shape, np.float32)
    for mask, spec in zip(masks, inputs):
        valid = mask != grid.NODATA_MASK
        effective = valid & ((mask == 0) if spec['invert'] else (mask == 1))
        missing |= ~valid
        if spec['mode'] == 'exclude':
            excluded |= effective
        else:
            score += np.float32(spec['weight']) * effective
    result = np.where(excluded, EXCLUDED, np.where(missing, NO_DATA, score)).astype(np.float32)
    result[~scope] = np.nan
    return result


def summarize(result, inputs, masks, scope):
    eligible = result >= 0
    add_weights = [i['weight'] for i in inputs if i['mode'] == 'add']
    scores = result[eligible]
    values, counts = np.unique(scores, return_counts=True)
    if values.size <= 64:
        distribution = [{'score': float(v), 'cells': int(c)} for v, c in zip(values, counts)]
    else:
        edges = np.linspace(float(scores.min()), float(scores.max()), 21)
        histogram, _ = np.histogram(scores, edges)
        distribution = [{'from': float(a), 'to': float(b), 'cells': int(c)} for a, b, c in zip(edges, edges[1:], histogram)]
    per_input = []
    for mask, spec in zip(masks, inputs):
        inside = mask[scope]
        valid = inside != grid.NODATA_MASK
        ones = int(((inside == 0) if spec['invert'] else (inside == 1))[valid].sum())
        per_input.append({'id': spec['id'], 'name': spec['name'], 'effective_ones': ones, 'nodata': int((~valid).sum())})
    return {
        'cells': {'in_scope': int(scope.sum()), 'eligible': int(eligible.sum()),
                  'excluded': int((result == EXCLUDED).sum()), 'no_data': int((result == NO_DATA).sum())},
        'cell_area_km2': grid.CELL * grid.CELL / 1e6,
        'scored': bool(add_weights),
        'max_possible': float(sum(add_weights)),
        'max_score': float(scores.max()) if scores.size else None,
        'distribution': distribution,
        'inputs': per_input,
        'warnings': ['All Add weights are zero; every eligible cell scores 0.'] if add_weights and not any(add_weights) else [],
        'encoding': {'eligible': 'score ≥ 0', 'excluded': EXCLUDED, 'no_data': NO_DATA, 'outside': 'NoData'},
    }


def start(scenario_id, version, idempotency_key=None):
    """Submit an overlay job for one saved scenario version. Used by the Run button and the assistant alike."""
    stored = scenarios.get(scenario_id, version)
    with database() as connection:
        resolve_inputs(scenarios.parse(stored['spec']), connection)
    request = {'scenario_id': str(scenario_id), 'version': version}
    # The job ID doubles as the run ID, so a completed job and its run are one record pair.
    return jobs.submit('overlay', request, lambda context: run(context, scenario_id, version, context.job_id), idempotency_key)


def run(context, scenario_id, version, run_id):
    with connect() as connection:
        record = connection.execute('SELECT name, spec FROM app.scenario_versions WHERE scenario_id = %s AND version = %s',
                                    (scenario_id, version)).fetchone()
        if not record:
            raise JobError('The scenario version no longer exists')
        spec = scenarios.parse(record['spec'])
        try:
            inputs = resolve_inputs(spec, connection)
        except HTTPException as error:
            detail = error.detail
            raise JobError(detail['message'] if isinstance(detail, dict) else detail) from None
    scope = grid.scope_mask(spec.scope)
    masks = []
    for index, spec_input in enumerate(inputs):
        context.progress(0.05 + 0.5 * index / len(inputs), f'Reading {spec_input["name"]}')
        masks.append(grid.read_mask(spec_input['raster_table']))
    context.progress(0.6, 'Combining masks')
    result = combine(masks, inputs, scope)
    summary = summarize(result, inputs, masks, scope)
    summary['scope'] = {**spec.scope.model_dump(), 'bounds_3857': grid.mask_bounds_3857(scope)}
    context.progress(0.7, 'Storing result in PostGIS')
    table = f'run_{run_id.hex[:16]}'
    try:
        qualified = grid.write_raster('results', table, [result], nodata=float('nan'), cancelled=context.cancelled)
    except InterruptedError:
        context.check()
    context.check()
    with connect() as connection:
        row = connection.execute("""
            INSERT INTO app.runs (run_id, scenario_id, scenario_version, name, spec, inputs, result_table, summary, algorithm_version)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING run_number""",
            (run_id, scenario_id, version, record['name'], spec.model_dump_json(), json.dumps(inputs), qualified,
             json.dumps(summary), ALGORITHM)).fetchone()
    return {'run_id': str(run_id), 'run_number': row['run_number'], 'summary': summary}


def public(row):
    return {'run_id': str(row['run_id']), 'run_number': row['run_number'], 'scenario_id': str(row['scenario_id']),
            'scenario_version': row['scenario_version'], 'name': row['name'], 'spec': row['spec'],
            'inputs': [{k: v for k, v in i.items() if k != 'raster_table'} for i in row['inputs']],
            'summary': row['summary'], 'algorithm_version': row['algorithm_version'],
            'created_at': row['created_at'].isoformat()}


def list_runs(hidden=False, query=''):
    with database() as connection:
        rows = connection.execute("""SELECT * FROM app.runs WHERE hidden = %s
            AND (%s = '' OR strpos(lower(name), lower(%s)) > 0 OR run_number::text = %s
                 OR run_id::text = %s)
            ORDER BY run_number DESC LIMIT 200""", (hidden, query, query, query, query)).fetchall()
    return [public(row) for row in rows]


def set_hidden(run_id, hidden):
    with database(read_only=False) as connection:
        row = connection.execute('UPDATE app.runs SET hidden = %s WHERE run_id = %s RETURNING run_id',
                                 (hidden, run_id)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail='Unknown run')
    return {'run_id': str(run_id), 'hidden': hidden}


def delete(run_id):
    """Permanently delete a run, its result raster and its job; a deleted scenario left without runs goes too."""
    with database(read_only=False) as connection, connection.transaction():
        row = connection.execute('DELETE FROM app.runs WHERE run_id = %s RETURNING scenario_id, result_table',
                                 (run_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail='Unknown run')
        schema, table = row['result_table'].split('.', 1)
        if schema != 'results':
            raise HTTPException(status_code=500, detail='Unexpected result table location')
        connection.execute(sql.SQL('DROP TABLE IF EXISTS {}.{}').format(sql.Identifier(schema), sql.Identifier(table)))
        connection.execute('DELETE FROM app.jobs WHERE job_id = %s', (run_id,))
        connection.execute("""DELETE FROM app.scenarios s WHERE s.scenario_id = %s AND s.deleted_at IS NOT NULL
                              AND NOT EXISTS (SELECT 1 FROM app.runs r WHERE r.scenario_id = s.scenario_id)""",
                           (row['scenario_id'],))
    return {'run_id': str(run_id), 'deleted': True}


def get_row(run_id):
    with database() as connection:
        row = connection.execute('SELECT * FROM app.runs WHERE run_id = %s', (run_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail='Unknown run')
    return row


def explain(run_id, lon, lat):
    """Per-layer contribution at one cell, read from the immutable inputs of the run."""
    row = get_row(run_id)
    index = grid.cell_index(lon, lat)
    if index is None:
        return {'status': 'outside', 'layers': []}
    r, c = index
    x = grid.TRANSFORM[0] + (c + 0.5) * grid.CELL
    y = grid.TRANSFORM[3] - (r + 0.5) * grid.CELL
    point = 'ST_SetSRID(ST_Point(%(x)s, %(y)s), 3071)'

    def value(connection, table):
        schema, name = grid.split_table(table)
        found = connection.execute(f'SELECT ST_Value(rast, 1, {point}) AS v FROM {schema}."{name}" '
                                   f'WHERE ST_Intersects(rast, {point}) LIMIT 1', {'x': x, 'y': y}).fetchone()
        v = found['v'] if found else None
        return None if v is None or v != v else float(v)

    with database() as connection:
        result = value(connection, row['result_table'])
        layers = []
        for spec in row['inputs']:
            binary = value(connection, spec['raster_table'])
            effective = None if binary is None else (1 - binary if spec['invert'] else binary)
            contribution = None if effective is None else (
                ('Excluded' if effective == 1 else 'Not excluded') if spec['mode'] == 'exclude' else spec['weight'] * effective)
            layers.append({'id': spec['id'], 'layer_id': spec['layer_id'], 'name': spec['name'], 'mode': spec['mode'], 'weight': spec['weight'], 'invert': spec['invert'],
                           'binary': binary, 'effective': effective, 'contribution': contribution})
    status = ('outside' if result is None else 'excluded' if result == EXCLUDED else
              'no_data' if result == NO_DATA else 'eligible')
    return {'status': status, 'score': result if status == 'eligible' else None, 'cell': {'row': r, 'column': c},
            'layers': layers}
