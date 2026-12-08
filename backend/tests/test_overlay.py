"""Hand-checked overlay and density calculations on tiny grids (no database needed)."""
import numpy as np
import pytest

from app import overlay
from app.grid import NODATA_MASK as N

SCOPE = np.ones((2, 3), bool)


def masks(*rows):
    return [np.array(r, np.uint8) for r in rows]


def inputs(*specs):
    return [dict(id=str(i), name=str(i), mode=m, weight=w, invert=inv) for i, (m, w, inv) in enumerate(specs)]


def test_weights_sum_without_normalization():
    layers = masks([[1, 1, 0], [0, 1, 1]], [[1, 0, 0], [0, 1, 1]], [[1, 1, 1], [0, 0, 1]])
    result = overlay.combine(layers, inputs(('add', 2, False), ('add', 3, False), ('add', 5, False)), SCOPE)
    np.testing.assert_array_equal(result, [[10, 7, 5], [0, 5, 10]])


def test_exclusion_is_not_a_zero_score_and_beats_nodata():
    layers = masks([[1, 0, 0], [N, 1, 0]], [[1, 1, N], [1, 0, 0]])
    result = overlay.combine(layers, inputs(('exclude', None, False), ('add', 4, False)), SCOPE)
    np.testing.assert_array_equal(result, [[-1, 4, -2], [-2, -1, 0]])


def test_invert_swaps_only_valid_cells_and_twice_restores():
    base = masks([[1, 0, N], [0, 1, 1]])
    once = overlay.combine(base, inputs(('add', 1, True)), SCOPE)
    np.testing.assert_array_equal(once, [[0, 1, -2], [1, 0, 0]])
    inverted = [np.where(base[0] == N, N, 1 - base[0]).astype(np.uint8)]
    twice = overlay.combine(inverted, inputs(('add', 1, True)), SCOPE)
    np.testing.assert_array_equal(twice, overlay.combine(base, inputs(('add', 1, False)), SCOPE))


def test_inverted_exclude_removes_cells_outside_the_mask():
    result = overlay.combine(masks([[1, 0, 0], [0, 0, 1]]), inputs(('exclude', None, True)), SCOPE)
    np.testing.assert_array_equal(result, [[0, -1, -1], [-1, -1, 0]])


def test_cells_outside_scope_are_nodata():
    scope = np.array([[True, False, True], [True, True, False]])
    result = overlay.combine(masks([[1, 1, 1], [1, 1, 1]]), inputs(('add', 2, False)), scope)
    assert np.isnan(result[0, 1]) and np.isnan(result[1, 2])
    summary = overlay.summarize(result, inputs(('add', 2, False)), masks([[1, 1, 1], [1, 1, 1]]), scope)
    assert summary['cells'] == {'in_scope': 4, 'eligible': 4, 'excluded': 0, 'no_data': 0}
    assert summary['distribution'] == [{'score': 2.0, 'cells': 4}]


def test_zero_weights_are_flagged():
    layers = masks([[1, 1, 1], [1, 1, 1]])
    result = overlay.combine(layers, inputs(('add', 0, False)), SCOPE)
    assert overlay.summarize(result, inputs(('add', 0, False)), layers, SCOPE)['warnings']


def test_legacy_statewide_scope_is_upgraded():
    from app.scenarios import ScenarioSpec, Scope
    assert ScenarioSpec.model_validate({'scope': 'wisconsin', 'layers': []}).scope == Scope(kind='state', ids=['55'])
    assert Scope(kind='county', ids=['55025', '55025', '55001']).ids == ['55001', '55025']


def test_scope_rejects_unsafe_or_foreign_ids():
    from pydantic import ValidationError
    from app.scenarios import Scope
    for bad in ({'kind': 'county', 'ids': ["55025'); DROP TABLE x;--"]}, {'kind': 'state', 'ids': ['17']},
                {'kind': 'county', 'ids': []}):
        with pytest.raises(ValidationError):
            Scope.model_validate(bad)


def test_point_symbols_grow_into_disks_without_wrapping():
    from app import render
    mask = np.zeros((9, 9), bool)
    mask[0, 4] = True
    grown = render.dilate(mask, 2)
    assert grown[2, 4] and grown[0, 2] and not grown[8, 4]
