"""Background jobs persisted in app.jobs: queued → running → completed/failed/cancelled.

Work runs on a small in-process thread pool. Cancellation is cooperative: a job
checks its flag between steps and never publishes a result after cancelling.
"""
import json
import logging
import traceback
import uuid
from concurrent.futures import ThreadPoolExecutor

from fastapi import HTTPException

from .db import connect, database

log = logging.getLogger(__name__)
EXECUTOR = ThreadPoolExecutor(max_workers=2, thread_name_prefix='job')
PUBLIC = ('job_id', 'kind', 'status', 'request', 'progress', 'message', 'error', 'output',
          'cancel_requested', 'created_at', 'started_at', 'finished_at')


class Cancelled(Exception):
    pass


class JobError(Exception):
    """An expected failure with a message the user can act on."""


class Context:
    def __init__(self, job_id):
        self.job_id = job_id

    def _update(self, **fields):
        assignments = ', '.join(f'{name} = %({name})s' for name in fields)
        with connect() as connection:
            connection.execute(f'UPDATE app.jobs SET {assignments} WHERE job_id = %(job_id)s', {**fields, 'job_id': self.job_id})

    def progress(self, fraction, message):
        self.check()
        self._update(progress=fraction, message=message)

    def cancelled(self):
        with connect() as connection:
            return connection.execute('SELECT cancel_requested FROM app.jobs WHERE job_id = %s',
                                      (self.job_id,)).fetchone()['cancel_requested']

    def check(self):
        if self.cancelled():
            raise Cancelled


def public(row):
    job = {key: row[key] for key in PUBLIC}
    for key in ('created_at', 'started_at', 'finished_at'):
        job[key] = job[key].isoformat() if job[key] else None
    job['job_id'] = str(job['job_id'])
    return job


def get(job_id):
    with database() as connection:
        row = connection.execute('SELECT * FROM app.jobs WHERE job_id = %s', (job_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail='Unknown job')
    return public(row)


def submit(kind, request, work, idempotency_key=None):
    """Create a job and start it; a repeated idempotency key returns the original job."""
    job_id = uuid.uuid4()
    with database(read_only=False) as connection:
        row = connection.execute("""
            INSERT INTO app.jobs (job_id, kind, status, request, idempotency_key) VALUES (%s, %s, 'queued', %s, %s)
            ON CONFLICT (idempotency_key) DO NOTHING RETURNING *""",
            (job_id, kind, json.dumps(request), idempotency_key)).fetchone()
        if row is None:
            row = connection.execute('SELECT * FROM app.jobs WHERE idempotency_key = %s', (idempotency_key,)).fetchone()
            if row['kind'] != kind or row['request'] != request:
                raise HTTPException(status_code=409, detail='Idempotency key already used with different parameters')
            return public(row)
    EXECUTOR.submit(_run, job_id, work)
    return public(row)


def _run(job_id, work):
    context = Context(job_id)
    with connect() as connection:
        started = connection.execute("""UPDATE app.jobs SET status = 'running', started_at = now()
                                        WHERE job_id = %s AND status = 'queued' AND NOT cancel_requested RETURNING job_id""",
                                     (job_id,)).fetchone()
    if not started:
        context._update(status='cancelled', finished_at='now')
        return
    try:
        output = work(context)
        context._update(status='completed', progress=1, message='Completed', output=json.dumps(output), finished_at='now')
    except Cancelled:
        context._update(status='cancelled', message='Cancelled', finished_at='now')
    except JobError as error:
        context._update(status='failed', error=str(error), finished_at='now')
    except Exception as error:  # noqa: BLE001 - reported to the user, logged in full
        log.error('Job %s failed:\n%s', job_id, traceback.format_exc())
        context._update(status='failed', error=f'Internal error: {error}', finished_at='now')


def cancel(job_id):
    with database(read_only=False) as connection:
        row = connection.execute("""
            UPDATE app.jobs SET cancel_requested = CASE WHEN status IN ('queued', 'running') THEN true ELSE cancel_requested END,
                   status = CASE WHEN status = 'queued' THEN 'cancelled' ELSE status END,
                   finished_at = CASE WHEN status = 'queued' THEN now() ELSE finished_at END
            WHERE job_id = %s RETURNING *""", (job_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail='Unknown job')
    return public(row)


def recover():
    """Jobs interrupted by a restart can never finish; mark them failed."""
    with connect() as connection:
        connection.execute("""UPDATE app.jobs SET status = 'failed', error = 'Interrupted by a server restart',
                              finished_at = now() WHERE status IN ('queued', 'running')""")
