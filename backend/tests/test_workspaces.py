"""Workspace revision contracts with a fake database; no deployed data are changed."""
from contextlib import contextmanager
from datetime import datetime, timezone
from uuid import uuid4

import pytest
from fastapi import HTTPException
from app import workspaces

SPEC = {'scope': {'kind': 'state', 'ids': ['55']}, 'layers': []}


class Connection:
    """Holds one workspace row and answers the statements workspaces.py issues."""
    def __init__(self, row=None):
        self.row, self.result = row, None

    def transaction(self):
        @contextmanager
        def block():
            yield
        return block()

    def execute(self, statement, params=()):
        self.result = None
        if statement.startswith('UPDATE app.workspaces'):
            *values, workspace_id, revision = params
            if self.row and self.row['workspace_id'] == workspace_id and self.row['revision'] == revision:
                self.row.update(revision=revision + 1, updated_at=datetime.now(timezone.utc))
                self.result = self.row
        elif statement.startswith('INSERT INTO app.workspaces'):
            self.row = {'workspace_id': params[0], 'scenario_id': params[1], 'base_version': params[2], 'name': params[3],
                        'spec': SPEC, 'revision': 1, 'updated_at': datetime.now(timezone.utc)}
            self.result = self.row
        elif statement.startswith('SELECT') and 'app.workspaces' in statement:
            self.result = self.row
        elif statement.startswith('SELECT 1 FROM app.scenarios'):
            self.result = None
        return self

    def fetchone(self):
        return self.result


@pytest.fixture
def db(monkeypatch):
    connection = Connection()

    @contextmanager
    def database(**kwargs):
        yield connection

    monkeypatch.setattr(workspaces, 'database', database)
    monkeypatch.setattr(workspaces, '_check_layers', lambda spec, connection: None)
    return connection


def body(**extra):
    return workspaces.WorkspaceUpdate(name='Draft', spec=SPEC, **extra)


def test_create_then_update_bumps_revision(db):
    created = workspaces.create(workspaces.WorkspaceWrite(name='Draft', spec=SPEC))
    assert created['revision'] == 1
    updated = workspaces.update(db.row['workspace_id'], body(revision=1))
    assert updated['revision'] == 2


def test_stale_revision_is_rejected_without_writing(db):
    workspaces.create(workspaces.WorkspaceWrite(name='Draft', spec=SPEC))
    workspace_id = db.row['workspace_id']
    workspaces.update(workspace_id, body(revision=1))
    with pytest.raises(HTTPException) as error:
        workspaces.update(workspace_id, body(revision=1))
    assert error.value.status_code == 409 and error.value.detail['current_revision'] == 2
    assert db.row['revision'] == 2


def test_unknown_workspace_is_404(db):
    with pytest.raises(HTTPException) as error:
        workspaces.update(uuid4(), body(revision=1))
    assert error.value.status_code == 404


@pytest.mark.parametrize('extra', [{'scenario_id': uuid4()}, {'base_version': 3}])
def test_scenario_and_version_must_come_together(db, extra):
    with pytest.raises(HTTPException) as error:
        workspaces.create(workspaces.WorkspaceWrite(name='Draft', spec=SPEC, **extra))
    assert error.value.status_code == 422


def test_deleted_or_unknown_scenario_is_rejected(db):
    with pytest.raises(HTTPException) as error:
        workspaces.create(workspaces.WorkspaceWrite(name='Draft', spec=SPEC, scenario_id=uuid4(), base_version=1))
    assert error.value.status_code == 422 and error.value.detail == 'Unknown scenario'
