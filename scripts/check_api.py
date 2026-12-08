"""End-to-end API check against the running stack: python scripts/check_api.py [base-url]."""
import json
import sys
import time
import urllib.error
import urllib.request
import uuid

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8080'
PNG = bytes([0x89]) + b'PNG'


def call(method, path, body=None, headers=None, expect=200):
    request = urllib.request.Request(BASE + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                     headers={'Content-Type': 'application/json', **(headers or {})})
    try:
        with urllib.request.urlopen(request, timeout=300) as response:
            status, data = response.status, response.read()
    except urllib.error.HTTPError as error:
        status, data = error.code, error.read()
    assert status == expect, f'{method} {path}: expected {expect}, got {status}: {data[:300]}'
    return json.loads(data) if data[:1] in (b'{', b'[') else data


def wait(job):
    while job['status'] in ('queued', 'running'):
        time.sleep(0.5)
        job = call('GET', f"/api/jobs/{job['job_id']}")
    assert job['status'] == 'completed', job
    return job['output']


def tool(name, source, output, params):
    started = time.time()
    result = wait(call('POST', f'/api/tools/{name}', {'source_layer_id': source, 'name': output, 'params': params}, expect=202))
    print(f"{result['label']:<55} {time.time() - started:5.1f}s  {result['stats']}")
    return result['layer']


catalog = {layer['name']: layer for layer in call('GET', '/api/catalog')['items']}
transmission = catalog['Transmission Network']['layer_id']

# Validation happens before any job is queued; field names never reach SQL unchecked.
call('POST', '/api/tools/threshold', {'source_layer_id': transmission, 'name': 'x',
     'params': {'rules': [{'field': 'voltage; DROP TABLE x', 'op': '>', 'value': 1}]}}, expect=422)
call('POST', '/api/tools/threshold', {'source_layer_id': transmission, 'name': 'x',
     'params': {'rules': [{'field': 'owner', 'op': '>', 'value': 'A'}]}}, expect=422)

high = tool('threshold', transmission, 'High voltage', {'rules': [{'field': 'voltage', 'op': '>', 'value': 115}]})
assert not high['overlay_ready'] and high['has_vector']
buffered = tool('buffer', high['layer_id'], 'High voltage 5 km', {'distance': 5, 'unit': 'km'})
mask = tool('rasterize', buffered['layer_id'], 'High voltage 5 km mask', {'all_touched': False})
assert mask['overlay_ready'] and [op['tool'] for op in mask['lineage']] == ['threshold', 'buffer', 'rasterize']
wetlands = catalog['Wetlands']['layer_id']
wet20 = tool('threshold', wetlands, 'Wetland cells', {'input': 'raster', 'rules': [{'field': 'pixel_value', 'op': '=', 'value': 1}]})
assert wet20['overlay_ready']
call('POST', '/api/tools/density', {'source_layer_id': wetlands, 'name': 'x', 'params': {}}, expect=404)
tribal = tool('point', catalog['Tribal Lands']['layer_id'], 'Tribal land points', {'method': 'inside'})
assert tribal['geometry_type'] == 'point' and tribal['feature_count'] == catalog['Tribal Lands']['feature_count']
call('POST', '/api/tools/point', {'source_layer_id': transmission, 'name': 'x', 'params': {}}, expect=422)
extent = call('GET', f"/api/catalog/{tribal['layer_id']}/extent")['bbox']
assert -93 < extent[0] < extent[2] < -86 and 42 < extent[1] < extent[3] < 47.5
# Buffers grow features (there are no raster buffers); the grid comes from Rasterize.
near_features = tool('buffer', catalog['Open Water']['layer_id'], 'Near open water 2 mi', {'distance': 2, 'unit': 'mi'})
assert not near_features['overlay_ready'] and near_features['geometry_type'] == 'polygon'
near_water = tool('rasterize', near_features['layer_id'], 'Near open water 2 mi mask', {'all_touched': False})
assert near_water['overlay_ready']
parks_source = next(layer for name, layer in catalog.items() if name.startswith('National parks'))
assert parks_source['raster_semantics'] == 'presence' and not parks_source['overlay_ready']
parks = tool('rasterize', parks_source['layer_id'], 'National parks mask', {'all_touched': False})

layers = [
    {'id': 'a', 'layer_id': mask['layer_id'], 'name': mask['name'], 'mode': 'add', 'weight': 3},
    {'id': 'b', 'layer_id': near_water['layer_id'], 'name': near_water['name'], 'mode': 'add', 'weight': 2},
    {'id': 'c', 'layer_id': wet20['layer_id'], 'name': wet20['name'], 'mode': 'exclude'},
    {'id': 'd', 'layer_id': parks['layer_id'], 'name': parks['name'], 'mode': 'exclude'},
    {'id': 'e', 'layer_id': transmission, 'name': 'Transmission (display only)', 'mode': 'reference'},
]
scenario = call('POST', '/api/scenarios', {'name': 'API check', 'spec': {'layers': layers}}, expect=201)
call('POST', '/api/scenarios', {'name': 'bad', 'spec': {'layers': [{**layers[0], 'weight': -1}]}}, expect=422)
unprepared = call('POST', '/api/scenarios', {'name': 'unprepared', 'spec': {'layers': [
    {**layers[0], 'layer_id': tribal['layer_id']}]}}, expect=201)
call('POST', '/api/runs', {'scenario_id': unprepared['scenario_id'], 'version': 1}, expect=422)

saved = call('PUT', f"/api/scenarios/{scenario['scenario_id']}", {'base_version': 1, 'name': 'API check', 'spec': {'layers': layers}})
assert saved['version'] == 2
call('PUT', f"/api/scenarios/{scenario['scenario_id']}", {'base_version': 1, 'name': 'stale', 'spec': {'layers': []}}, expect=409)

key = str(uuid.uuid4())
started = time.time()
job = call('POST', '/api/runs', {'scenario_id': scenario['scenario_id'], 'version': 2}, {'Idempotency-Key': key}, expect=202)
again = call('POST', '/api/runs', {'scenario_id': scenario['scenario_id'], 'version': 2}, {'Idempotency-Key': key}, expect=202)
assert again['job_id'] == job['job_id'], 'An idempotency key must not start a second run'
result = wait(job)
summary = result['summary']
print(f"Run {result['run_number']:02d} {time.time() - started:5.1f}s  cells={summary['cells']}  scores={summary['distribution']}")
assert summary['max_possible'] == 5 and {d['score'] for d in summary['distribution']} <= {0, 2, 3, 5}
cells = summary['cells']
assert cells['eligible'] + cells['excluded'] + cells['no_data'] == cells['in_scope']
assert cells['eligible'] > 0 and cells['no_data'] < cells['in_scope'] * 0.01, 'Most in-scope cells must be classified'

run = result['run_id']
cell = call('GET', f'/api/runs/{run}/cell?lon=-89.40&lat=43.07')
print('Madison cell:', cell['status'], cell['score'], [(l['name'], l['binary'], l['contribution']) for l in cell['layers']])
if cell['status'] == 'eligible':
    assert cell['score'] == sum(l['contribution'] for l in cell['layers'] if l['mode'] == 'add')
image = call('GET', f'/api/runs/{run}/render.png?bbox=-10450000,5250000,-9550000,5950000&width=600&height=470&outline=true')
assert image[:4] == PNG
assert any(r['run_id'] == run for r in call('GET', '/api/runs')['items'])

# Analysis area: Dane County only, versus statewide; unknown IDs are rejected.
call('POST', '/api/scenarios', {'name': 'bad scope', 'spec': {'scope': {'kind': 'county', 'ids': ['55999']}, 'layers': layers}}, expect=422)
dane = call('POST', '/api/scenarios', {'name': 'Dane only', 'spec': {'scope': {'kind': 'county', 'ids': ['55025']}, 'layers': layers}}, expect=201)
dane_run = wait(call('POST', '/api/runs', {'scenario_id': dane['scenario_id'], 'version': 1}, expect=202))
dane_cells, bounds = dane_run['summary']['cells'], dane_run['summary']['scope']['bounds_3857']
print(f"Dane County run: {dane_cells}  bounds={[round(b) for b in bounds]}")
assert 280_000 < dane_cells['in_scope'] < 360_000, 'Dane County is about 1,240 sq mi, i.e. ~320,000 one-hectare cells'
assert dane_cells['in_scope'] < cells['in_scope'] / 20 and bounds[0] < -9_950_000 < bounds[2]
print('PASS: tool chain, polygon to point, extent, validation, stale save, idempotent run, overlay summary, '
      'cell explanation, result image, county analysis area.')
