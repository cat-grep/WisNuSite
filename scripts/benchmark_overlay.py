"""Statewide overlay timing (M5 benchmark): python scripts/benchmark_overlay.py [api-base-url]

Runs two statewide scenarios built from imported 0/1 masks (3 and 6 inputs), each twice: the first
run reads the masks from PostGIS, the second finds them in the API's array cache. Prints job
seconds from submission to completion and deletes the runs and scenarios it made.
"""
import json
import sys
import time
import urllib.request
import uuid

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8000'


def call(method, path, body=None):
    request = urllib.request.Request(BASE + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                     headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(request, timeout=600) as response:
        data = response.read()
    return json.loads(data) if data else None


masks = sorted((l for l in call('GET', '/api/catalog')['items'] if l['overlay_ready'] and l['kind'] == 'dataset'), key=lambda l: l['name'])
assert len(masks) >= 6, 'needs six imported 0/1 masks'
rows, made = [], []
try:
    for count in (3, 6):
        layers = [{'id': f'b{i}', 'layer_id': m['layer_id'], 'name': m['name'], 'mode': 'add' if i % 2 else 'exclude', 'weight': 1}
                  for i, m in enumerate(masks[:count])]
        scenario = call('POST', '/api/scenarios', {'name': f'Benchmark {count} inputs {uuid.uuid4().hex[:6]}',
                                                    'spec': {'scope': {'kind': 'state', 'ids': ['55']}, 'layers': layers}})
        made.append(scenario['scenario_id'])
        for attempt in ('first', 'repeat'):
            started = time.perf_counter()
            job = call('POST', '/api/runs', {'scenario_id': scenario['scenario_id'], 'version': 1})
            while (state := call('GET', f"/api/jobs/{job['job_id']}"))['status'] in ('queued', 'running'):
                time.sleep(0.2)
            assert state['status'] == 'completed', state
            rows.append((count, attempt, time.perf_counter() - started, state['output']['summary']['cells']['in_scope']))
    for count, attempt, seconds, cells in rows:
        print(f'{count} inputs, {attempt:6} run: {seconds:5.1f} s  ({cells:,} cells in scope)')
finally:
    for run in call('GET', '/api/runs')['items']:
        if run['scenario_id'] in made:
            call('DELETE', f"/api/runs/{run['run_id']}")
    for scenario_id in made:
        call('DELETE', f'/api/scenarios/{scenario_id}')
