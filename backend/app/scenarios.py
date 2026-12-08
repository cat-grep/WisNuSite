"""Scenarios with immutable versions. A save names its base version; stale saves get 409."""
import json
import uuid
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import BaseModel, Field, model_validator

from .db import database

Weight = Annotated[float, Field(ge=0, le=100, allow_inf_nan=False)]


class LayerSpec(BaseModel):
    id: Annotated[str, Field(min_length=1, max_length=64)]
    layer_id: Annotated[str, Field(min_length=1, max_length=64)]
    name: Annotated[str, Field(min_length=1, max_length=200)]
    visible: bool = True
    mode: Literal['reference', 'exclude', 'add'] = 'reference'
    weight: Weight = 1
    invert: bool = False
    color: Annotated[str, Field(pattern=r'^#[0-9a-fA-F]{6}$')] = '#6c8e7d'
    opacity: Annotated[int, Field(ge=0, le=100)] = 75
    point_size: Annotated[int, Field(ge=2, le=24)] = 6
    line_width: Annotated[int, Field(ge=1, le=12)] = 1


SCOPE_TABLES = {'state': 'admin.states', 'county': 'admin.counties', 'municipality': 'admin.municipalities'}


class Scope(BaseModel):
    """Analysis area: the whole state, or a union of counties or of cities, towns and villages."""
    kind: Literal['state', 'county', 'municipality'] = 'state'
    ids: Annotated[list[Annotated[str, Field(pattern=r'^[0-9]{2,10}$')]], Field(min_length=1, max_length=500)] = ['55']

    @model_validator(mode='before')
    @classmethod
    def legacy(cls, value):
        return {'kind': 'state', 'ids': ['55']} if value == 'wisconsin' else value

    @model_validator(mode='after')
    def statewide_only_wisconsin(self):
        if self.kind == 'state' and self.ids != ['55']:
            raise ValueError('Only Wisconsin (55) is available as a statewide analysis area')
        self.ids = sorted(set(self.ids))
        return self


class ScenarioSpec(BaseModel):
    scope: Scope = Scope()
    layers: Annotated[list[LayerSpec], Field(max_length=100)] = []

    def overlay_inputs(self):
        """One switch controls display and participation; reference layers never participate."""
        return [layer for layer in self.layers if layer.visible and layer.mode != 'reference']


Name = Annotated[str, Field(min_length=1, max_length=200)]


class ScenarioCreate(BaseModel):
    name: Name
    spec: ScenarioSpec


class ScenarioSave(ScenarioCreate):
    base_version: Annotated[int, Field(ge=1)]


def _check_scope(scope, connection):
    column = 'statefp' if scope.kind == 'state' else 'geoid'
    found = {row['id'] for row in connection.execute(
        f'SELECT {column} AS id FROM {SCOPE_TABLES[scope.kind]} WHERE {column} = ANY(%s)', (scope.ids,))}
    missing = sorted(set(scope.ids) - found)
    if missing:
        raise HTTPException(status_code=422, detail=f'Unknown analysis area IDs: {", ".join(missing[:10])}')


def _check_layers(spec, connection):
    _check_scope(spec.scope, connection)
    ids = {layer.layer_id for layer in spec.layers}
    if not ids:
        return
    found = {row['layer_id'] for row in connection.execute('SELECT layer_id FROM app.layers WHERE layer_id = ANY(%s)', (list(ids),))}
    missing = sorted(ids - found)
    if missing:
        raise HTTPException(status_code=422, detail=f'Unknown layers: {", ".join(missing)}')
    if len({layer.id for layer in spec.layers}) != len(spec.layers):
        raise HTTPException(status_code=422, detail='Layer instance IDs must be unique')


def _public(row):
    return {'scenario_id': str(row['scenario_id']), 'name': row['name'], 'version': row['version'],
            'spec': row['spec'], 'created_at': row['created_at'].isoformat()}


def create(body: ScenarioCreate):
    scenario_id = uuid.uuid4()
    with database(read_only=False) as connection, connection.transaction():
        _check_layers(body.spec, connection)
        connection.execute('INSERT INTO app.scenarios (scenario_id, name, current_version) VALUES (%s, %s, 1)',
                           (scenario_id, body.name))
        connection.execute('INSERT INTO app.scenario_versions (scenario_id, version, name, spec) VALUES (%s, 1, %s, %s)',
                           (scenario_id, body.name, body.spec.model_dump_json()))
    return get(scenario_id)


def save(scenario_id, body: ScenarioSave):
    with database(read_only=False) as connection, connection.transaction():
        current = connection.execute('SELECT current_version FROM app.scenarios '
                                     'WHERE scenario_id = %s AND deleted_at IS NULL FOR UPDATE',
                                     (scenario_id,)).fetchone()
        if not current:
            raise HTTPException(status_code=404, detail='Unknown scenario')
        if current['current_version'] != body.base_version:
            raise HTTPException(status_code=409, detail={
                'message': 'This scenario was changed elsewhere. Reload it before saving.',
                'current_version': current['current_version']})
        _check_layers(body.spec, connection)
        version = body.base_version + 1
        connection.execute('INSERT INTO app.scenario_versions (scenario_id, version, name, spec) VALUES (%s, %s, %s, %s)',
                           (scenario_id, version, body.name, body.spec.model_dump_json()))
        connection.execute('UPDATE app.scenarios SET current_version = %s, name = %s, updated_at = now() WHERE scenario_id = %s',
                           (version, body.name, scenario_id))
    return get(scenario_id)


def get(scenario_id, version=None):
    with database() as connection:
        row = connection.execute("""
            SELECT v.* FROM app.scenario_versions v JOIN app.scenarios s USING (scenario_id)
            WHERE v.scenario_id = %s AND v.version = coalesce(%s, s.current_version) AND s.deleted_at IS NULL""", (scenario_id, version)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail='Unknown scenario or version')
    return _public(row)


def list_all():
    with database() as connection:
        rows = connection.execute('SELECT scenario_id, name, current_version, updated_at FROM app.scenarios '
                                  'WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 100').fetchall()
    return [{'scenario_id': str(r['scenario_id']), 'name': r['name'], 'version': r['current_version'],
             'updated_at': r['updated_at'].isoformat()} for r in rows]


def delete(scenario_id):
    """Remove a scenario without runs; otherwise mark it deleted and move its runs to the archive."""
    with database(read_only=False) as connection, connection.transaction():
        found = connection.execute('SELECT 1 FROM app.scenarios WHERE scenario_id = %s AND deleted_at IS NULL FOR UPDATE',
                                   (scenario_id,)).fetchone()
        if not found:
            raise HTTPException(status_code=404, detail='Unknown scenario')
        if connection.execute("SELECT 1 FROM app.jobs WHERE kind = 'overlay' AND status IN ('queued', 'running') "
                              "AND request->>'scenario_id' = %s LIMIT 1", (str(scenario_id),)).fetchone():
            raise HTTPException(status_code=409, detail='An overlay for this scenario is still running.')
        archived = connection.execute('UPDATE app.runs SET hidden = true WHERE scenario_id = %s AND NOT hidden RETURNING run_id',
                                      (scenario_id,)).fetchall()
        has_runs = archived or connection.execute('SELECT 1 FROM app.runs WHERE scenario_id = %s LIMIT 1',
                                                  (scenario_id,)).fetchone()
        if has_runs:
            connection.execute('UPDATE app.scenarios SET deleted_at = now() WHERE scenario_id = %s', (scenario_id,))
        else:
            connection.execute('DELETE FROM app.scenarios WHERE scenario_id = %s', (scenario_id,))
    return {'scenario_id': str(scenario_id), 'runs_archived': len(archived), 'retained': bool(has_runs)}


def parse(spec):
    return ScenarioSpec.model_validate(json.loads(spec) if isinstance(spec, str) else spec)
