"""Run exports on a synthetic grid: area counts, the CSV summary and the GeoTIFF keep the stored codes."""
import csv
import io
import uuid
from datetime import datetime, timezone

import numpy as np
import pytest
from osgeo import gdal

from app import exports, grid, overlay

E, N = overlay.EXCLUDED, overlay.NO_DATA


def test_area_counts_keep_exclusion_and_missing_data_apart_and_add_up():
    nan = np.nan
    result = np.array([[0, 2, E, nan],
                       [N, 1, E, 3],
                       [nan, nan, 4, 0]], np.float32)
    zone = np.array([[1, 1, 1, 1],
                     [1, 2, 2, 2],
                     [2, 2, 0, 0]], np.int32)
    areas = [{'zone': 1, 'geoid': '55001', 'name': 'Adams County', 'county': None},
             {'zone': 2, 'geoid': '55003', 'name': 'Ashland County', 'county': None},
             {'zone': 3, 'geoid': '55005', 'name': 'Barron County', 'county': None}]
    rows = exports.by_area(result, zone, areas, 'county')
    assert [r['name'] for r in rows] == ['Adams County', 'Ashland County', 'Not in a Wisconsin county'], 'empty areas are left out'
    adams, ashland, outside = rows
    assert (adams['cells'], adams['eligible'], adams['excluded'], adams['no_data']) == (4, 2, 1, 1)
    assert adams['mean_score'] == 1.0 and adams['max_score'] == 2.0, 'excluded and missing cells are not scores of 0'
    assert (ashland['cells'], ashland['eligible'], ashland['excluded'], ashland['mean_score']) == (3, 2, 1, 2.0)
    assert (outside['geoid'], outside['cells'], outside['max_score']) == (None, 2, 4.0)
    assert sum(r['cells'] for r in rows) == int(np.isfinite(result).sum())
    assert adams['area_mi2'] == 0.0154 and adams['eligible_percent'] == 50.0, 'square miles: 4 cells are 0.0154 mi²'
    unscored = exports.by_area(result, zone, areas, 'county', scored=False)
    assert all(r['mean_score'] is None and r['max_score'] is None for r in unscored)


@pytest.fixture
def stored_run(monkeypatch):
    """A run of two Add/Exclude inputs over a small area, as overlay.run stores it."""
    result = np.full((grid.HEIGHT, grid.WIDTH), np.nan, np.float32)
    result[100:110, 200:220] = 2.0
    result[100:105, 200:205] = E
    result[109, 219] = N
    inputs = [{'id': 'a', 'layer_id': 'x_add', 'name': 'Roads', 'mode': 'add', 'weight': 2.0, 'invert': False},
              {'id': 'b', 'layer_id': 'x_ex', 'name': 'Water', 'mode': 'exclude', 'weight': None, 'invert': True}]
    masks = [np.where(np.isfinite(result), 1, grid.NODATA_MASK).astype(np.uint8)] * 2
    summary = overlay.summarize(result, inputs, masks, np.isfinite(result))
    row = {'run_id': uuid.uuid4(), 'run_number': 7, 'name': 'Test plan', 'scenario_id': uuid.uuid4(), 'scenario_version': 3,
           'spec': {'scope': {'kind': 'county', 'ids': ['55025']}}, 'inputs': inputs, 'summary': summary, 'algorithm_version': 'overlay-v1',
           'result_table': 'results.run_test', 'created_at': datetime(2026, 11, 4, tzinfo=timezone.utc)}
    monkeypatch.setattr(overlay, 'get_row', lambda run_id: row)
    monkeypatch.setattr(grid, 'read_values', lambda table: result)
    return row, result


def test_summary_csv_matches_the_stored_summary(stored_run):
    row, result = stored_run
    text, name = exports.summary_csv(row['run_id'])
    assert name == 'run-07' and text.startswith('﻿')
    lines = list(csv.DictReader(io.StringIO(text.lstrip('﻿'))))
    cells = {r['item']: int(r['cells']) for r in lines if r['section'] == 'cells'}
    assert cells == row['summary']['cells'] == {'in_scope': 200, 'eligible': 174, 'excluded': 25, 'no_data': 1}
    assert {r['item']: r['area_mi2'] for r in lines if r['section'] == 'cells'}['eligible'] == '0.6718'
    assert [(r['item'], int(r['cells'])) for r in lines if r['section'] == 'score'] == [('2', 174)]
    inputs = [r for r in lines if r['section'] == 'input']
    assert inputs[0]['detail'].startswith('Add, weight 2;') and inputs[1]['detail'].startswith('Exclude, inverted;')


def test_geotiff_is_the_stored_band_cropped_to_the_area_with_codes_and_metadata(stored_run):
    row, result = stored_run
    data, name = exports.geotiff(row['run_id'])
    path = f'/vsimem/{uuid.uuid4().hex}.tif'
    gdal.FileFromMemBuffer(path, data)
    try:
        ds = gdal.Open(path)
        band = ds.GetRasterBand(1)
        array = band.ReadAsArray()
        assert (ds.RasterXSize, ds.RasterYSize) == (20, 10), 'cropped to the analysis area'
        x0, cell, _, y0, _, minus = ds.GetGeoTransform()
        assert (cell, minus) == (grid.CELL, -grid.CELL)
        assert x0 == grid.TRANSFORM[0] + 200 * grid.CELL and y0 == grid.TRANSFORM[3] - 100 * grid.CELL, 'still on the shared grid'
        assert '3071' in ds.GetProjection() or 'Wisconsin' in ds.GetProjection()
        assert np.isnan(band.GetNoDataValue())
        assert np.array_equal(array, result[100:110, 200:220], equal_nan=True)
        assert ((array == E).sum(), (array == N).sum(), (array >= 0).sum()) == (25, 1, 174)
        assert ds.GetMetadataItem('RUN_ID') == str(row['run_id']) and 'excluded' in ds.GetMetadataItem('ENCODING')
    finally:
        gdal.Unlink(path)
