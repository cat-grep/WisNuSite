"""Two runs compared cell by cell on synthetic grids: classes, shared-area totals, settings and exact attribution."""
import uuid
from datetime import datetime, timezone

import numpy as np
import pytest

from app import comparison, exports, grid, overlay

E, N, nan = overlay.EXCLUDED, overlay.NO_DATA, np.nan
C = comparison.CODE


def run(number, inputs, result, max_possible, masks, scope=None):
    table = f'results.run_{uuid.uuid4().hex[:8]}'
    tables = [f'imports.m_{uuid.uuid4().hex[:8]}' for _ in inputs]
    inputs = [{**i, 'raster_table': t, 'version_id': i.get('version_id', 'v1')} for i, t in zip(inputs, tables)]
    return {'run_id': uuid.uuid4(), 'run_number': number, 'name': f'Plan {number}', 'scenario_id': uuid.uuid4(), 'scenario_version': 1,
            'spec': {'scope': scope or {'kind': 'state', 'ids': ['55']}}, 'inputs': inputs, 'result_table': table,
            'summary': {'max_possible': max_possible, 'scored': True}, 'algorithm_version': 'overlay-v1',
            'created_at': datetime(2026, 11, 26, tzinfo=timezone.utc)}, result, dict(zip(tables, masks))


def add(layer, weight, **extra):
    return {'id': layer, 'layer_id': layer, 'name': layer.title(), 'mode': 'add', 'weight': weight, 'invert': False, **extra}


def exclude(layer, **extra):
    return {'id': layer, 'layer_id': layer, 'name': layer.title(), 'mode': 'exclude', 'weight': None, 'invert': False, **extra}


def test_every_cell_gets_one_class_and_only_shared_cells_are_compared():
    a = np.array([[1, 1, 1, E, 2, N, nan, 1]], np.float32)
    b = np.array([[2, 0, 1, 1, E, 1, 1, nan]], np.float32)
    assert comparison.classify(a, b).tolist() == [[C['higher'], C['lower'], C['same'], C['newly_eligible'], C['newly_excluded'],
                                                   C['newly_eligible'], C['only_b'], C['only_a']]]
    both_excluded = comparison.classify(np.array([[E, E, N, 1]], np.float32), np.array([[E, N, N, N]], np.float32))
    assert both_excluded.tolist() == [[C['excluded_both'], C['no_data'], C['no_data'], C['no_data']]]
    assert comparison.classify(np.array([[nan]], np.float32), np.array([[nan]], np.float32)).tolist() == [[0]]


def test_scores_with_different_maxima_are_compared_as_shares():
    # 1 of 1 and 3 of 3 are both the top score; 1 of 2 against 1 of 3 is lower.
    a, b = np.array([[1, 1]], np.float32), np.array([[3, 1]], np.float32)
    assert comparison.classify(a, b, 1.0, 3.0).tolist() == [[C['same'], C['lower']]]
    assert comparison.classify(a, b).tolist() == [[C['higher'], C['same']]], 'raw scores when the maxima agree'


def test_statistics_cover_the_shared_area_and_the_change_is_b_minus_a():
    row_a, a, _ = run(1, [], np.array([[1, 2, E, N, 1]], np.float32), 2, [])
    row_b, b, _ = run(2, [], np.array([[2, E, E, 1, nan]], np.float32), 2, [])
    s = comparison.statistics(a, b, comparison.classify(a, b), row_a, row_b)
    assert s['shared_cells'] == 4 and s['runs']['a']['in_scope'] == 5 and s['runs']['b']['in_scope'] == 4
    assert {k: s['runs']['a'][k] for k in comparison.STATES} == {'eligible': 2, 'excluded': 1, 'no_data': 1}, 'the cell only in A is not counted'
    assert s['change'] == {'eligible': 0, 'excluded': 1, 'no_data': -1}
    assert s['transitions']['eligible_to_excluded'] == 1 and s['transitions']['no_data_to_eligible'] == 1
    assert s['classes']['only_a'] == 1 and s['classes']['newly_excluded'] == 1 and s['classes']['higher'] == 1
    assert sum(s['transitions'].values()) == s['shared_cells']
    assert s['score_basis'] == 'score' and s['score_change'] == {'cells': 1, 'mean': 1.0, 'higher': 1, 'lower': 0, 'same': 0}


def test_settings_mark_added_removed_and_changed_inputs_including_new_data():
    row_a, _, _ = run(1, [add('roads', 1), exclude('water'), add('slope', 2), exclude('parks')], None, 3, [None] * 4)
    row_b, _, _ = run(2, [add('roads', 1), exclude('water', invert=True), add('slope', 2, version_id='v2'), exclude('tribal')], None, 3, [None] * 4)
    found = {x['layer_id']: x for x in comparison.settings(row_a, row_b)['inputs']}
    assert found['tribal']['status'] == 'added' and found['parks']['status'] == 'removed'
    assert found['water']['changes'] == ['invert'] and found['slope']['changes'] == ['data'], 'a re-imported layer is not the same input'
    assert found['roads']['status'] == 'unchanged' and found['water']['b']['text'] == 'Exclude, inverted'
    assert [x['status'] for x in comparison.settings(row_a, row_b)['inputs']][:2] == ['added', 'removed'], 'changes are listed first'


def test_attribution_names_the_exclusions_and_score_shares_add_up():
    road, water, wet = [np.array([[v for v in row]], np.uint8) for row in ([1, 1, 0, 1, 0], [0, 1, 0, 0, 0], [1, 0, 0, 0, 1])]
    # A: Add roads ×1, Exclude water. B: Add roads ×2, Exclude wetlands (new). Same maximum, so raw scores compare.
    row_a, a, ma = run(1, [add('roads', 1), exclude('water')], np.array([[1, E, 0, 1, 0]], np.float32), 2, [road, water])
    row_b, b, mb = run(2, [add('roads', 2), exclude('wetlands')], np.array([[E, 2, 0, 2, E]], np.float32), 2, [road, wet])
    classes = comparison.classify(a, b)
    found = comparison.attribution(a, b, classes, row_a, row_b, [road, water], [road, wet])
    assert found['newly_excluded']['cells'] == 2 and found['newly_excluded']['by_input'][0]['name'] == 'Wetlands'
    assert found['newly_excluded']['by_input'][0]['status'] == 'added'
    assert found['newly_eligible']['by_input'] == [{'layer_id': 'water', 'name': 'Water', 'cells': 1, 'mi2': 0.0039, 'status': 'removed', 'changes': []}]
    both = np.isin(classes, [C['higher'], C['lower'], C['same']])
    total = sum(x['total'] for x in found['score_change']['by_input'])
    assert total == pytest.approx(float((b[both] - a[both]).sum())), 'the shares add up to the whole score change'
    assert found['score_change']['by_input'][0]['name'] == 'Roads' and found['score_change']['by_input'][0]['changes'] == ['weight']


def test_area_rows_add_up_and_follow_the_shared_area():
    a = np.array([[1, 1, E, 1], [0, N, 1, nan]], np.float32)
    b = np.array([[E, 1, 1, 1], [0, 1, 1, 1]], np.float32)
    zone = np.array([[1, 1, 2, 2], [2, 2, 0, 2]], np.int32)
    areas = [{'zone': 1, 'geoid': '55001', 'name': 'Adams County', 'county': None}, {'zone': 2, 'geoid': '55003', 'name': 'Ashland County', 'county': None}]
    rows = comparison.by_area(a, b, comparison.classify(a, b), zone, areas, 'county')
    by = {r['name']: r for r in rows}
    assert by['Adams County']['change_mi2'] == -0.0039 and by['Adams County']['newly_excluded_mi2'] == 0.0039, 'one cell is 0.003861 mi²'
    assert by['Ashland County']['cells'] == 4 and by['Ashland County']['change_mi2'] == 0.0077, 'the cell only in B is left out'
    assert rows[0]['name'] == 'Adams County', 'largest loss first'
    assert sum(r['cells'] for r in rows) == int((np.isfinite(a) & np.isfinite(b)).sum())


@pytest.fixture
def stored(monkeypatch):
    """Two statewide runs on the real grid size, stored as overlay.run stores them."""
    shape = (grid.HEIGHT, grid.WIDTH)
    scope = np.zeros(shape, bool)
    scope[100:120, 200:240] = True
    road, wet = np.zeros(shape, np.uint8), np.zeros(shape, np.uint8)
    road[100:110, 200:240] = 1
    wet[115:120, 200:240] = 1

    def result(inputs, masks):
        return overlay.combine(masks, inputs, scope)
    ia, ib = [add('roads', 1)], [add('roads', 1), exclude('wetlands')]
    row_a, a, ma = run(1, ia, None, 1, [road])
    row_b, b, mb = run(2, ib, None, 1, [road, wet])
    results = {row_a['result_table']: result(row_a['inputs'], [road]), row_b['result_table']: result(row_b['inputs'], [road, wet])}
    masks = {**ma, **mb}
    by_id = {row_a['run_id']: row_a, row_b['run_id']: row_b}
    monkeypatch.setattr(overlay, 'get_row', lambda run_id: by_id[run_id])
    monkeypatch.setattr(grid, 'read_values', lambda table: results[table])
    monkeypatch.setattr(grid, 'read_mask', lambda table: masks[table])
    return row_a, row_b


def test_a_stored_pair_compares_and_downloads(stored):
    row_a, row_b = stored
    data = comparison.compare(row_a['run_id'], row_b['run_id'])
    s = data['statistics']
    assert s['shared_cells'] == 800 and s['change']['eligible'] == -200 and s['classes']['newly_excluded'] == 200
    assert data['attribution']['newly_excluded']['by_input'][0]['name'] == 'Wetlands'
    assert data['settings']['inputs'][0]['status'] == 'added'
    text, name = comparison.summary_csv(row_a['run_id'], row_b['run_id'])
    assert name == 'run-01-vs-run-02' and 'newly_excluded,200' in text
    tif, _ = comparison.geotiff(row_a['run_id'], row_b['run_id'])
    assert tif[:2] in (b'II', b'MM')
    with pytest.raises(Exception):
        comparison.compare(row_a['run_id'], row_a['run_id'])
