"""Integration smoke check ONLY for the isolated, initially empty public install.

Run inside its API container. Creates and deletes two test scenarios/runs.
The public-package marker and empty application-state preconditions protect the research DB.
"""
import json
import time
import urllib.request
import uuid

from app.db import connect

BASE = 'http://frontend'


def call(method, path, body=None):
    request = urllib.request.Request(BASE + path, method=method,
                                     data=json.dumps(body).encode() if body is not None else None,
                                     headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(request, timeout=120) as response:
        data = response.read()
    return json.loads(data) if data[:1] in (b'{', b'[') else data


def main():
    with connect(read_only=True) as conn:
        assert conn.execute("SELECT to_regclass('app.public_package') IS NOT NULL AS ok").fetchone()['ok'], 'Not a public install'
        expected = conn.execute('SELECT source_count FROM app.public_package').fetchone()['source_count']
        for table in ('scenarios', 'runs', 'jobs', 'layer_notes', 'assistant_usage', 'workspaces'):
            assert conn.execute('SELECT count(*) AS n FROM app.' + table).fetchone()['n'] == 0, 'Requires fresh public install'
        assert conn.execute("SELECT count(*) AS n FROM app.layers WHERE kind='derived'").fetchone()['n'] == 0
    deadline = time.monotonic() + 180
    catalog = call('GET', '/api/catalog')['items']
    while len(catalog) != expected and time.monotonic() < deadline:
        time.sleep(1)
        catalog = call('GET', '/api/catalog')['items']
    assert len(catalog) == expected
    assert not any(x['layer_id'] in ('d_heritage_sites_3cdd66', 'd_other_parks_na_0410b5') for x in catalog)
    boundaries = call('GET', '/api/boundaries')
    assert boundaries and not call('GET', '/api/boundaries/municipalities')['features']
    wet = next(x for x in catalog if x['name'] == 'Wetlands')
    assert wet['overlay_ready']
    samples = catalog[:4] + [wet] if wet not in catalog[:4] else catalog[:5]
    for layer in samples:
        query = '?bbox=-10300000,5200000,-9600000,6100000&width=240&height=240'
        assert call('GET', '/api/catalog/' + layer['layer_id'] + '/render.png' + query).startswith(b'\x89PNG')
    scenarios, runs = [], []
    try:
        for inverted in (False, True):
            scenario = call('POST', '/api/scenarios', {
                'name': 'Public install verification ' + uuid.uuid4().hex[:8],
                'spec': {'scope': {'kind': 'county', 'ids': ['55025']},
                         'layers': [{'id': 'wet', 'layer_id': wet['layer_id'], 'name': 'Wetlands',
                                     'mode': 'exclude', 'invert': inverted}]}})
            scenarios.append(scenario['scenario_id'])
            job = call('POST', '/api/runs', {'scenario_id': scenario['scenario_id'], 'version': scenario['version']})
            deadline = time.monotonic() + 120
            while job['status'] in ('queued', 'running') and time.monotonic() < deadline:
                time.sleep(0.5)
                job = call('GET', '/api/jobs/' + job['job_id'])
            assert job['status'] == 'completed', job
            output = job['output']
            runs.append(output['run_id'])
            cells = output['summary']['cells']
            assert cells['eligible'] + cells['excluded'] + cells['no_data'] == cells['in_scope']
            assert 300000 < cells['in_scope'] < 350000
            assert call('GET', '/api/runs/' + runs[-1] + '/summary.csv')
            tiff = call('GET', '/api/runs/' + runs[-1] + '/export.tif')
            assert tiff[:4] in (b'II*\x00', b'MM\x00*')
        assert call('GET', '/api/comparisons?a=' + runs[0] + '&b=' + runs[1])
        assert call('GET', '/api/comparisons/areas.csv?kind=county&a=' + runs[0] + '&b=' + runs[1])
    finally:
        for run in runs:
            call('DELETE', '/api/runs/' + run)
        for scenario in scenarios:
            call('DELETE', '/api/scenarios/' + scenario)
    print(f'PASS: {expected} source layers, reference map, {len(samples)} layer images, two county overlays, comparison, CSV/GeoTIFF and cleanup.')


if __name__ == '__main__':
    main()
