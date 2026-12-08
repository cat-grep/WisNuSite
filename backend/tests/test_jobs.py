"""Job retry contracts with a fake database; no deployed data are changed."""
from contextlib import contextmanager
from uuid import uuid4

import pytest
from fastapi import HTTPException
from app import jobs


@pytest.mark.parametrize('kind,payload,conflict', [
    ('overlay', {'version': 1}, False),
    ('buffer', {'version': 1}, True),
    ('overlay', {'version': 2}, True),
])
def test_idempotency_requires_identical_request(monkeypatch, kind, payload, conflict):
    row = dict.fromkeys(jobs.PUBLIC)
    row.update(job_id=uuid4(), kind='overlay', request={'version': 1}, status='running')

    class Connection:
        def execute(self, statement, params):
            self.insert = 'INSERT' in statement
            return self

        def fetchone(self):
            return None if self.insert else row

    @contextmanager
    def database(**kwargs):
        yield Connection()

    monkeypatch.setattr(jobs, 'database', database)
    monkeypatch.setattr(jobs.EXECUTOR, 'submit', lambda *args: pytest.fail('Retry scheduled duplicate work'))
    if conflict:
        with pytest.raises(HTTPException) as error:
            jobs.submit(kind, payload, None, 'same-key')
        assert error.value.status_code == 409
    else:
        assert jobs.submit(kind, payload, None, 'same-key')['job_id'] == str(row['job_id'])
