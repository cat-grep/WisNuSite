"""Conservative source-only packages. Run inside the API image; see docs/PUBLIC_DATA.md.

Exports use a read-only transaction and COPY of explicit columns, never pg_dump.
Restore accepts only the checked-in policy and a database with no user relations.
"""
import argparse
import gzip
import hashlib
import json
import re
from pathlib import Path

import psycopg
from psycopg import sql
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

IDENTIFIER = re.compile(r'[a-z][a-z0-9_]*\Z')
VERSION = re.compile(r'[a-f0-9]{64}\Z')
TYPE = re.compile(r'(?:integer|bigint|smallint|double precision|real|boolean|text|'
                  r'date|timestamp (?:with|without) time zone|'
                  r'character varying(?:\([0-9]+\))?|numeric(?:\([0-9]+(?:,[0-9]+)?\))?|'
                  r'geometry\((?:(?:Multi)?(?:Point|LineString|Polygon)|Geometry)(?:Z|M|ZM)?,3071\))\Z')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def write_json(path, value):
    Path(path).write_text(json.dumps(value, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')


def table_name(value):
    parts = value.split('.')
    require(len(parts) == 2 and parts[0] == 'imports' and IDENTIFIER.fullmatch(parts[1]),
            'Only explicit imports tables are permitted')
    return sql.Identifier(*parts)


def valid_column(value):
    # Quoted with sql.Identifier everywhere; spaces and original source field names are valid.
    return isinstance(value, str) and 0 < len(value.encode('utf-8')) <= 63 and not any(ord(c) < 32 for c in value)


def read_policy(path):
    policy = json.loads(Path(path).read_text(encoding='utf-8'))
    require(policy.get('schema_version') == 1, 'Unsupported policy version')
    entries = policy['entries']
    ids = [entry['layer_id'] for entry in entries]
    require(len(ids) == len(set(ids)), 'Duplicate policy layer ID')
    for entry in entries:
        require(entry['status'] in ('approved', 'unverified', 'restricted', 'excluded'), 'Invalid review status')
        require(IDENTIFIER.fullmatch(entry['layer_id']), 'Invalid layer ID')
        if entry['status'] != 'approved':
            continue
        require(VERSION.fullmatch(entry['version_id']), 'Approved version must be pinned')
        require(entry['role'] in ('source', 'boundary'), 'Invalid layer role')
        require(entry.get('attribution') and entry.get('modifications'), 'Missing release notices')
        evidence = policy['evidence'][entry['evidence']]
        if evidence.get('basis') == 'owner_review':
            review = policy.get('owner_review', {})
            require(entry.get('owner_decision') == 'include' and
                    review.get('decisions', {}).get(entry['layer_id'], {}).get('decision') == 'include' and
                    VERSION.fullmatch(review.get('sha256', '')),
                    'Owner approval needs an explicit include decision and a frozen review record')
            require(evidence.get('publisher_terms_verified') is False and evidence.get('license') is None,
                    'Owner decision must not masquerade as verified publisher licensing')
        else:
            require((evidence.get('url') or '').startswith('https://') and evidence.get('license')
                    and evidence.get('reviewed_on'), 'Approval needs dated publisher evidence')
        require(entry.get('vector_table') or entry.get('raster_table'), 'No approved data table')
        for key in ('vector_table', 'raster_table'):
            if entry.get(key):
                table_name(entry[key])
        columns = entry['columns']
        require(len({c['name'] for c in columns}) == len(columns), 'Duplicate column')
        for column in columns:
            require(valid_column(column['name']) and TYPE.fullmatch(column['type']),
                    'Unreviewed column name/type')
        if entry.get('vector_table'):
            require(any(c['name'] == 'geom' and c['type'].startswith('geometry(') for c in columns),
                    'Approved vector needs an explicit geometry column')
    approved = [e for e in entries if e['status'] == 'approved']
    require(approved, 'No layers approved for distribution')
    require({'admin_states', 'admin_counties', 'admin_countries'} <= {e['layer_id'] for e in approved},
            'Required map boundaries must be cleared')
    return policy


def descriptors(entry):
    for kind in ('vector', 'raster'):
        table = entry.get(kind + '_table')
        if table:
            columns = entry['columns'] if kind == 'vector' else [
                {'name': 'rid', 'type': 'bigint'}, {'name': 'rast', 'type': 'raster'}]
            yield kind, table, columns, entry['layer_id'] + '_' + kind + '.csv.gz'


def connection(read_only=False):
    return psycopg.connect(row_factory=dict_row, connect_timeout=10,
                           options='-c statement_timeout=600000' +
                           (' -c default_transaction_read_only=on' if read_only else ''))


def rights_review(policy):
    return {e['layer_id']: {
        'basis': policy['evidence'][e['evidence']].get('basis', 'publisher_evidence'),
        'license': policy['evidence'][e['evidence']].get('license'),
        'owner_decision': e.get('owner_decision'),
        'excluded_columns': e.get('excluded_columns', [])}
        for e in policy['entries'] if e['status'] == 'approved'}


def assert_current(conn, policy):
    live = {r['layer_id']: r for r in conn.execute(
        "SELECT layer_id,version_id,vector_table,raster_table FROM app.layers WHERE kind='dataset'")}
    reviewed = {e['layer_id']: e for e in policy['entries'] if not e['layer_id'].startswith('admin_')}
    require(set(live) == set(reviewed), 'Source catalog changed; review new/removed sources before export')
    for entry in policy['entries']:
        if entry['status'] != 'approved':
            continue
        if entry['role'] == 'boundary':
            row = conn.execute('SELECT fingerprint AS version_id,record FROM imports.dataset_registry '
                               'WHERE dataset_id=%s ORDER BY created_at DESC LIMIT 1',
                               (entry['layer_id'],)).fetchone()
            require(row is not None, 'Missing boundary provenance')
            current = {'version_id': row['version_id'], **row['record']['database']}
        else:
            current = live[entry['layer_id']]
        require(all(current.get(k) == entry.get(k) for k in
                    ('version_id', 'vector_table', 'raster_table')), 'Approved source changed: ' + entry['layer_id'])
        for kind, table, columns, _ in descriptors(entry):
            require(conn.execute('SELECT to_regclass(%s) AS t', (table,)).fetchone()['t'], 'Missing table')
            if kind == 'vector':
                actual = {r['name']: r['type'] for r in conn.execute(
                    'SELECT attname AS name,format_type(atttypid,atttypmod) AS type '
                    'FROM pg_attribute WHERE attrelid=to_regclass(%s) AND attnum>0 AND NOT attisdropped', (table,))}
                require(all(actual.get(c['name']) == c['type'] for c in columns), 'Approved field schema changed')
                for column, value in entry.get('required_values', {}).items():
                    require(column in actual, 'Missing restriction flag')
                    unsafe = conn.execute(sql.SQL('SELECT 1 FROM {} WHERE {} IS DISTINCT FROM %s LIMIT 1').format(
                        table_name(table), sql.Identifier(column)), (value,)).fetchone()
                    require(unsafe is None, 'Source contains a record without the required unrestricted flag')


def export_package(policy_path, package):
    policy = read_policy(policy_path)
    approved = [e for e in policy['entries'] if e['status'] == 'approved']
    package = Path(package)
    # Refuse reuse so a stale excluded file cannot survive from an earlier export.
    require(not package.exists(), 'Output already exists; use a new empty package path')
    with connection(read_only=True) as conn:
        conn.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
        assert_current(conn, policy)
        package.mkdir(parents=True)
        manifest = {'format': 'wisnusite-public-copy-v2', 'policy_sha256': digest(policy_path),
                    'layers': [e['layer_id'] for e in approved], 'files': [],
                    'rights_review': rights_review(policy),
                    'owner_review': policy.get('owner_review'),
                    'omitted': [{'layer_id': e['layer_id'], 'name': e['name'], 'status': e['status'],
                                 'reason': e['reason']} for e in policy['entries'] if e['status'] != 'approved'],
                    'municipalities': 'Not included: source redistribution evidence unverified.'}
        for entry in approved:
            for kind, table, columns, filename in descriptors(entry):
                if kind == 'raster':
                    # No out-db paths; PostGIS forces raster band bytes inline.
                    selected = sql.SQL("rid, encode(ST_AsBinary(rast, true), 'hex') AS rast")
                else:
                    selected = sql.SQL(', ').join(sql.Identifier(c['name']) for c in columns)
                query = sql.SQL('COPY (SELECT {} FROM {}) TO STDOUT WITH (FORMAT CSV)').format(
                    selected, table_name(table))
                count = conn.execute(sql.SQL('SELECT count(*) AS n FROM {}').format(table_name(table))).fetchone()['n']
                with gzip.open(package / filename, 'wb', compresslevel=6) as output:
                    with conn.cursor().copy(query) as copy:
                        for chunk in copy:
                            output.write(chunk)
                manifest['files'].append({'name': filename, 'rows': count, 'sha256': digest(package / filename)})
                print('Exported', entry['layer_id'], kind, count, flush=True)
        notices = ['# Data attribution and modifications\n',
                   'Project MIT terms do not replace the dataset terms below.\n',
                   'TIGER/Line® is a registered trademark of the U.S. Census Bureau. '
                   'These statistical boundaries are not legal land descriptions.\n']
        for entry in approved:
            evidence = policy['evidence'][entry['evidence']]
            rights = ('Owner-selected candidate; exact publisher license/evidence not recorded. '
                      'This is not independent legal clearance.' if evidence.get('basis') == 'owner_review'
                      else 'Publisher license evidence: ' + evidence['license'])
            notices.append('\n## ' + entry['name'] + '\n' + entry['attribution'] + '\n\n' +
                           entry['modifications'] + '\n\nRights review: ' + rights +
                           '\nSource reference: ' + (entry.get('source_url') or evidence.get('url') or 'not recorded') +
                           '\nEvidence URL: ' + (evidence.get('url') or 'not supplied') + '\n')
        (package / 'ATTRIBUTION.md').write_text('\n'.join(notices), encoding='utf-8')
        manifest['files'].append({'name': 'ATTRIBUTION.md', 'sha256': digest(package / 'ATTRIBUTION.md')})
        # Freeze the precise policy with each candidate so a later review cannot break old packages.
        (package / 'policy.json').write_bytes(Path(policy_path).read_bytes())
        manifest['files'].append({'name': 'policy.json', 'sha256': digest(package / 'policy.json')})
        write_json(package / 'manifest.json', manifest)
        files = [r['name'] for r in manifest['files']] + ['manifest.json']
        (package / 'SHA256SUMS').write_text(''.join(digest(package / f) + '  ' + f + '\n' for f in files), encoding='ascii')
    print('Source-only package complete:', package, flush=True)


def verify_package(policy_path, package):
    policy = read_policy(policy_path)
    package = Path(package)
    require(package.is_dir() and not package.is_symlink(), 'Expected an extracted trusted package directory')
    manifest = json.loads((package / 'manifest.json').read_text(encoding='utf-8'))
    require(manifest.get('format') in ('wisnusite-public-copy-v1', 'wisnusite-public-copy-v2'), 'Unsupported package format')
    require(manifest.get('policy_sha256') == digest(policy_path), 'Package and checked-in policy differ')
    approved = [e for e in policy['entries'] if e['status'] == 'approved']
    require(manifest.get('layers') == [e['layer_id'] for e in approved], 'Package layer allowlist mismatch')
    expected = {filename for e in approved for _, _, _, filename in descriptors(e)} | {'ATTRIBUTION.md'}
    if manifest['format'] == 'wisnusite-public-copy-v2':
        expected.add('policy.json')
        require(manifest.get('rights_review') == rights_review(policy) and
                manifest.get('owner_review') == policy.get('owner_review'), 'Rights review record mismatch')
    else:
        require(not policy.get('owner_review'), 'Owner-selected candidates require v2 review records')
    files = manifest['files']
    require(len(files) == len(expected) and {r['name'] for r in files} == expected, 'Package file allowlist mismatch')
    require({p.name for p in package.iterdir()} == expected | {'manifest.json', 'SHA256SUMS'},
            'Unexpected or missing package files')
    for record in files:
        path = package / record['name']
        require(path.is_file() and not path.is_symlink() and digest(path) == record['sha256'],
                'Checksum mismatch: ' + record['name'])
        if path.name.endswith('.csv.gz'):
            require(type(record.get('rows')) is int and record['rows'] >= 0, 'Invalid row count')
    expected_sums = {f: digest(package / f) for f in expected | {'manifest.json'}}
    actual_sums = {}
    for line in (package / 'SHA256SUMS').read_text(encoding='ascii').splitlines():
        sha, separator, filename = line.partition('  ')
        require(separator and filename not in actual_sums, 'Malformed checksum list')
        actual_sums[filename] = sha
    require(actual_sums == expected_sums, 'Checksum list mismatch')
    if manifest['format'] == 'wisnusite-public-copy-v2':
        require(digest(package / 'policy.json') == digest(policy_path), 'Embedded policy differs from selected policy')
    return policy, manifest


def assert_empty(conn):
    occupied = conn.execute("SELECT n.nspname,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
                            "WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' "
                            "AND n.nspname NOT LIKE 'pg_temp_%' AND c.relkind IN ('r','p','v','m','f','S') "
                            "AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass "
                            "AND d.objid=c.oid AND d.deptype='e') LIMIT 1").fetchone()
    require(occupied is None, 'Refusing restore: target contains user relations; use a fresh isolated database')


def restore_package(policy_path, package):
    # Check the entire payload before opening a write connection.
    policy, manifest = verify_package(policy_path, package)
    approved = [e for e in policy['entries'] if e['status'] == 'approved']
    records = {r['name']: r for r in manifest['files']}
    with connection() as conn:
        conn.execute('SELECT pg_advisory_xact_lock(3071, 8102)')
        assert_empty(conn)
        # All changes, including migrations, are one transaction. Failure rolls back.
        conn.execute('CREATE SCHEMA IF NOT EXISTS app')
        conn.execute('CREATE TABLE app.schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())')
        for migration in sorted(Path('/app/app/migrations').glob('*.sql')):
            conn.execute(migration.read_text(encoding='utf-8'))
            conn.execute('INSERT INTO app.schema_migrations(name) VALUES (%s)', (migration.name,))
        conn.execute('CREATE SCHEMA IF NOT EXISTS imports')
        conn.execute('CREATE SCHEMA IF NOT EXISTS admin')
        conn.execute('CREATE TABLE imports.dataset_registry (fingerprint text PRIMARY KEY, dataset_id text NOT NULL, '
                     'record jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now())')
        for entry in approved:
            for kind, table, columns, filename in descriptors(entry):
                definitions = sql.SQL(', ').join(sql.SQL('{} {}').format(sql.Identifier(c['name']), sql.SQL(c['type'])) for c in columns)
                if kind == 'vector':
                    require('ogc_fid' not in {c['name'] for c in columns}, 'Reserved release row identifier')
                    definitions = sql.SQL('ogc_fid bigserial PRIMARY KEY, ') + definitions
                conn.execute(sql.SQL('CREATE TABLE {} ({})').format(table_name(table), definitions))
                names = sql.SQL(', ').join(sql.Identifier(c['name']) for c in columns)
                with gzip.open(Path(package) / filename, 'rb') as stream:
                    with conn.cursor().copy(sql.SQL('COPY {} ({}) FROM STDIN WITH (FORMAT CSV)').format(table_name(table), names)) as copy:
                        while chunk := stream.read(1024 * 1024):
                            copy.write(chunk)
                count = conn.execute(sql.SQL('SELECT count(*) AS n FROM {}').format(table_name(table))).fetchone()['n']
                require(count == records[filename]['rows'], 'Restored row count mismatch')
                if kind == 'vector':
                    conn.execute(sql.SQL('CREATE INDEX ON {} USING gist (geom)').format(table_name(table)))
                else:
                    conn.execute(sql.SQL('ALTER TABLE {} ADD PRIMARY KEY (rid)').format(table_name(table)))
                    # Preparation tools need generated IDs when creating derived outputs, not source inserts.
                conn.execute(sql.SQL('ANALYZE {}').format(table_name(table)))
            metadata = entry['metadata']
            registry = {'database': {k: entry.get(k) for k in ('vector_table', 'raster_table')},
                        'config': {'catalog': {'Dataset Name': entry['name'], 'Publisher': metadata.get('publisher'),
                                              'Data Source (URL)': metadata.get('source_url')}},
                        'public_package': {'attribution': entry['attribution'], 'modifications': entry['modifications']}}
            conn.execute('INSERT INTO imports.dataset_registry(fingerprint,dataset_id,record) VALUES (%s,%s,%s)',
                         (entry['version_id'], entry['layer_id'], Jsonb(registry)))
            # API startup catalogs approved registry entries and recomputes their safe statistics.
            if entry['role'] == 'boundary':
                name = entry['layer_id'].removeprefix('admin_')
                if name in ('states', 'counties'):
                    projection = sql.SQL('geoid::text, name::text, statefp::text, geom')
                elif name == 'countries':
                    projection = sql.SQL('adm0_a3::text AS geoid, name::text, geom')
                else:
                    raise ValueError('Unsupported boundary role')
                conn.execute(sql.SQL('CREATE VIEW {} AS SELECT {} FROM {}').format(
                    sql.Identifier('admin', name), projection, table_name(entry['vector_table'])))
        # No unreviewed municipal geometry is copied. Empty reference is explicit in the manifest.
        conn.execute('CREATE TABLE admin.municipalities (geoid text, name text, kind text, county_geoid text, county text, '
                     'geom geometry(MultiPolygon,3071))')
        conn.execute("CREATE TABLE app.public_package (policy_sha256 text NOT NULL, source_count integer NOT NULL)")
        conn.execute('INSERT INTO app.public_package VALUES (%s,%s)',
                     (manifest['policy_sha256'], sum(e['role'] == 'source' for e in approved)))
    print('Restored approved source layers into an empty database; no private application state included.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('audit', 'export', 'verify', 'restore'))
    parser.add_argument('--policy', default='/policy.json')
    parser.add_argument('--package', default='/package/v3')
    args = parser.parse_args()
    if args.action == 'audit':
        policy = read_policy(args.policy)
        with connection(read_only=True) as conn:
            assert_current(conn, policy)
        for entry in policy['entries']:
            print(entry['status'], entry['layer_id'], entry['name'])
    elif args.action == 'export':
        export_package(args.policy, args.package)
    elif args.action == 'verify':
        _, manifest = verify_package(args.policy, args.package)
        print('Verified', len(manifest['layers']), 'selected source/reference entries')
    else:
        restore_package(args.policy, args.package)


if __name__ == '__main__':
    main()
