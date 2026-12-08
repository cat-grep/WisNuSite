"""Database access. Credentials come from the libpq PG* environment only."""
import os
from contextlib import contextmanager
from pathlib import Path

import psycopg
from fastapi import HTTPException
from psycopg.rows import dict_row

MIGRATIONS = Path(__file__).parent / 'migrations'


def connect(read_only=False, **kwargs):
    options = '-c statement_timeout=600000' + (' -c default_transaction_read_only=on' if read_only else '')
    return psycopg.connect(connect_timeout=5, row_factory=dict_row, options=options, **kwargs)


@contextmanager
def database(read_only=True):
    """Request-scoped connection; database outages become 503, not stack traces."""
    try:
        with connect(read_only=read_only) as connection:
            yield connection
    except psycopg.OperationalError:
        raise HTTPException(status_code=503, detail='Database unavailable') from None


def gdal_connection(schema=None, table=None, raster=False):
    """GDAL PostgreSQL/PostGISRaster connection string; libpq supplies host and credentials."""
    parts = [f"PG:dbname={os.environ.get('PGDATABASE', 'nuclear_siting')}"]
    if schema:
        parts.append(f'schema={schema}')
    if table:
        parts.append(f'table={table}')
    if raster:
        parts += ['column=rast', 'mode=2']
    return ' '.join(parts)


def migrate():
    """Apply numbered SQL migrations once, serialized across processes."""
    with connect() as connection:
        connection.execute('SELECT pg_advisory_lock(3071, 1)')
        try:
            connection.execute('CREATE SCHEMA IF NOT EXISTS app')
            connection.execute('CREATE TABLE IF NOT EXISTS app.schema_migrations '
                               '(name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())')
            connection.commit()
            applied = {row['name'] for row in connection.execute('SELECT name FROM app.schema_migrations')}
            for path in sorted(MIGRATIONS.glob('*.sql')):
                if path.name in applied:
                    continue
                with connection.transaction():
                    connection.execute(path.read_text(encoding='utf-8'))
                    connection.execute('INSERT INTO app.schema_migrations(name) VALUES (%s)', (path.name,))
        finally:
            connection.execute('SELECT pg_advisory_unlock(3071, 1)')
