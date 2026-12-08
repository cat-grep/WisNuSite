"""Workspace drafts: the unsaved state of one browser tab, visible to server tools.

Each write names the revision it was based on and bumps it by one; a stale revision
gets 409, so a server-side change (for example an approved assistant plan) can never be
overwritten by an older browser copy, and vice versa. Saved versions stay in scenarios.
"""
import uuid
from typing import Annotated

from fastapi import HTTPException
from pydantic import BaseModel, Field

from .db import database
from .scenarios import Name, ScenarioSpec, _check_layers

# Drafts are working copies, not history; abandoned tabs are pruned on the next create.
RETENTION_DAYS = 14


class WorkspaceWrite(BaseModel):
    name: Name
    spec: ScenarioSpec
    scenario_id: uuid.UUID | None = None
    base_version: Annotated[int, Field(ge=1)] | None = None


class WorkspaceUpdate(WorkspaceWrite):
    revision: Annotated[int, Field(ge=1)]


def _meta(row):
    return {'workspace_id': str(row['workspace_id']), 'revision': row['revision'], 'updated_at': row['updated_at'].isoformat()}


def _public(row):
    return {**_meta(row), 'name': row['name'], 'spec': row['spec'], 'base_version': row['base_version'],
            'scenario_id': str(row['scenario_id']) if row['scenario_id'] else None}


def _check(body, connection):
    if (body.scenario_id is None) != (body.base_version is None):
        raise HTTPException(status_code=422, detail='scenario_id and base_version go together')
    if body.scenario_id and not connection.execute('SELECT 1 FROM app.scenarios WHERE scenario_id = %s AND deleted_at IS NULL',
                                                   (body.scenario_id,)).fetchone():
        raise HTTPException(status_code=422, detail='Unknown scenario')
    _check_layers(body.spec, connection)


def create(body: WorkspaceWrite):
    with database(read_only=False) as connection, connection.transaction():
        _check(body, connection)
        connection.execute('DELETE FROM app.workspaces WHERE updated_at < now() - make_interval(days => %s)', (RETENTION_DAYS,))
        row = connection.execute('INSERT INTO app.workspaces (workspace_id, scenario_id, base_version, name, spec) '
                                 'VALUES (%s, %s, %s, %s, %s) RETURNING *',
                                 (uuid.uuid4(), body.scenario_id, body.base_version, body.name, body.spec.model_dump_json())).fetchone()
    return _meta(row)


def get(workspace_id):
    with database() as connection:
        row = connection.execute('SELECT * FROM app.workspaces WHERE workspace_id = %s', (workspace_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail='Unknown workspace')
    return _public(row)


def update(workspace_id, body: WorkspaceUpdate):
    with database(read_only=False) as connection, connection.transaction():
        _check(body, connection)
        row = connection.execute('UPDATE app.workspaces SET name = %s, spec = %s, scenario_id = %s, base_version = %s, '
                                 'revision = revision + 1, updated_at = now() WHERE workspace_id = %s AND revision = %s RETURNING *',
                                 (body.name, body.spec.model_dump_json(), body.scenario_id, body.base_version,
                                  workspace_id, body.revision)).fetchone()
        if not row:
            current = connection.execute('SELECT revision FROM app.workspaces WHERE workspace_id = %s', (workspace_id,)).fetchone()
            if not current:
                raise HTTPException(status_code=404, detail='Unknown workspace')
            raise HTTPException(status_code=409, detail={
                'message': 'This workspace changed since you last read it. Reload it before editing.',
                'current_revision': current['revision']})
    return _meta(row)
