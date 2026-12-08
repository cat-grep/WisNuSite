"""Run exports against the live stack (M3 exit check). Creates one Dane County run and deletes it.

Run inside the API image, which has GDAL:
  docker compose run --rm --no-deps -v ./scripts:/scripts api python /scripts/check_exports.py http://api:8000
Every exported count must equal the run's stored summary; exclusion and missing data keep their codes.
"""
import csv
import io
import json
import sys
import time
import urllib.request
import uuid

import numpy as np
from osgeo import gdal

gdal.UseExceptions()

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8000'
EXCLUDED, NO_DATA = -1.0, -2.0


def call(method, path, body=None):
    request = urllib.request.Request(BASE + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                     headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(request, timeout=300) as response:
        data, headers = response.read(), response.headers
    return (json.loads(data) if data[:1] in (b'{', b'[') else data), headers


def rows(text):
    assert text.startswith('﻿'), 'UTF-8 with a byte order mark for Excel'
    return list(csv.DictReader(io.StringIO(text[1:])))


masks = sorted((l for l in call('GET', '/api/catalog')[0]['items'] if l['overlay_ready'] and l['kind'] == 'dataset'), key=lambda l: l['name'])[:2]
assert len(masks) == 2, 'needs two imported 0/1 masks'
layers = [{'id': 'a', 'layer_id': masks[0]['layer_id'], 'name': masks[0]['name'], 'mode': 'add', 'weight': 2},
          {'id': 'b', 'layer_id': masks[1]['layer_id'], 'name': masks[1]['name'], 'mode': 'exclude', 'invert': False}]
scenario = call('POST', '/api/scenarios', {'name': f'Export check {uuid.uuid4().hex[:6]}',
                                            'spec': {'scope': {'kind': 'county', 'ids': ['55025']}, 'layers': layers}})[0]
try:
    job = call('POST', '/api/runs', {'scenario_id': scenario['scenario_id'], 'version': 1})[0]
    for _ in range(600):
        state = call('GET', f"/api/jobs/{job['job_id']}")[0]
        if state['status'] not in ('queued', 'running'):
            break
        time.sleep(1)
    assert state['status'] == 'completed', state
    run_id = state['output']['run_id']
    run = call('GET', f'/api/runs/{run_id}')[0]
    cells = run['summary']['cells']

    # GeoTIFF: the stored band, its codes and the analysis area.
    data, headers = call('GET', f'/api/runs/{run_id}/export.tif')
    assert headers['Content-Disposition'] == f"attachment; filename=\"run-{run['run_number']:02d}-result.tif\""
    path = f'/vsimem/{uuid.uuid4().hex}.tif'
    gdal.FileFromMemBuffer(path, data)
    ds = gdal.Open(path)
    array = ds.GetRasterBand(1).ReadAsArray()
    counted = {'in_scope': int(np.isfinite(array).sum()), 'eligible': int((array >= 0).sum()),
               'excluded': int((array == EXCLUDED).sum()), 'no_data': int((array == NO_DATA).sum())}
    assert counted == cells, (counted, cells)
    assert np.isnan(ds.GetRasterBand(1).GetNoDataValue()) and ds.GetGeoTransform()[1] == 100.0
    assert ds.GetMetadataItem('RUN_ID') == run_id
    scores = array[array >= 0]
    for d in run['summary']['distribution']:
        if 'score' in d:
            assert int((scores == d['score']).sum()) == d['cells'], d
    gdal.Unlink(path)

    # Summary CSV.
    lines = rows(call('GET', f'/api/runs/{run_id}/summary.csv')[0].decode('utf-8'))
    assert {r['item']: int(r['cells']) for r in lines if r['section'] == 'cells'} == cells
    assert {r['item']: float(r['area_mi2']) for r in lines if r['section'] == 'cells'}['in_scope'] == round(cells['in_scope'] * 10_000 / 2_589_988.110336, 4)

    # By county and municipality: totals equal the run; Dane County holds every cell of a Dane County run.
    for kind in ('county', 'municipality'):
        table = call('GET', f'/api/runs/{run_id}/areas?kind={kind}')[0]
        assert table['totals'] == {k: cells[k] for k in ('eligible', 'excluded', 'no_data')} | {'cells': cells['in_scope']}, (kind, table['totals'])
        exported = rows(call('GET', f'/api/runs/{run_id}/areas.csv?kind={kind}')[0].decode('utf-8'))
        assert sum(int(r['cells']) for r in exported) == cells['in_scope'] and len(exported) == len(table['rows'])
        if kind == 'county':
            assert [(r['name'], r['cells']) for r in table['rows']] == [('Dane County', cells['in_scope'])]
    print(f"PASS: run {run['run_number']} (Dane County, {cells['in_scope']} cells): GeoTIFF codes and score counts, summary CSV, "
          f"county and municipality tables ({len(table['rows'])} municipalities) all equal the stored summary.")
finally:
    for run in call('GET', '/api/runs')[0]['items']:
        if run['scenario_id'] == scenario['scenario_id']:
            call('DELETE', f"/api/runs/{run['run_id']}")
    call('DELETE', f"/api/scenarios/{scenario['scenario_id']}")
