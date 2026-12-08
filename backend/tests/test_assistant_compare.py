"""The assistant on the Compare page: run references, read-only answers from the comparison engine, acknowledged view changes."""
import uuid

import numpy as np

from app import comparison, overlay
from test_assistant_tools import Store, approve, modify, turn
from test_comparison import add, exclude, run

E = overlay.EXCLUDED
ROAD, WATER, WET = (np.array([v], np.uint8) for v in ([1, 1, 0, 1, 0], [0, 1, 0, 0, 0], [1, 0, 0, 0, 1]))
# Run 1: Add roads, Exclude water. Run 2: also Exclude wetlands. Run 3 shares run 2's name.
ROW_A, A, _ = run(1, [add('roads', 1), exclude('water')], np.array([[1, E, 0, 1, 0]], np.float32), 1, [ROAD, WATER])
ROW_B, B, _ = run(2, [add('roads', 1), exclude('wetlands')], np.array([[E, 1, 0, 1, E]], np.float32), 1, [ROAD, WET])
ROW_C = {**ROW_B, 'run_id': uuid.uuid4(), 'run_number': 3}
ZONE = np.array([[1, 1, 1, 2, 2]], np.int32)
AREAS = [{'zone': 1, 'geoid': '55025', 'name': 'Dane County', 'county': None}, {'zone': 2, 'geoid': '55001', 'name': 'Adams County', 'county': None}]


def engine(region=None):
    classes = comparison.classify(A, B)
    return classes, comparison.attribution(A, B, classes, ROW_A, ROW_B, [ROAD, WATER], [ROAD, WET], region)


class Runs(Store):
    """Store plus three stored runs and the comparison engine on run 1 against run 2."""

    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        self.compared = []

    def list_runs(self):
        return [overlay.public(r) for r in (ROW_C, ROW_B, ROW_A)]

    def compare(self, a, b):
        self.compared.append((str(a), str(b)))
        classes, attribution = engine()
        data = {'a': {}, 'b': {}, 'settings': comparison.settings(ROW_A, ROW_B), 'statistics': comparison.statistics(A, B, classes, ROW_A, ROW_B),
                'attribution': attribution, 'classes': []}
        return {**data, 'findings': comparison.findings(data, comparison.by_area(A, B, classes, ZONE, AREAS, 'county'))}

    def compare_areas(self, a, b, kind):
        return {'rows': comparison.by_area(A, B, comparison.classify(A, B), ZONE, AREAS, kind)}

    def compare_explain(self, a, b, kind, geoid):
        classes, attribution = engine(ZONE == 1)
        row = next(r for r in comparison.by_area(A, B, classes, ZONE, AREAS, kind) if r['geoid'] == geoid)
        return {'area': row, 'attribution': attribution}


def ask(store, actions, selected=(), page='compare', acknowledge=True):
    views = []

    def view(args):
        views.append(args)
        return {'applied': acknowledge, 'runs': args.get('runs') or [str(r) for r in selected], 'mode': args.get('mode')}
    result = turn(store, actions, review_plan=approve, page=page, selected=[str(r) for r in selected], compare_view=view)
    return result, views


PAIR = (ROW_A['run_id'], ROW_B['run_id'])


def test_naming_two_runs_selects_them_and_answers_from_the_engine():
    store = Runs()
    result, views = ask(store, [{'kind': 'select_runs', 'runs': ['run 1', '2']}, {'kind': 'compare_runs', 'focus': 'overview'}])
    assert result['status'] == 'completed' and result.get('review') is None, 'reading and selecting need no approval'
    assert views == [{'runs': [str(r) for r in PAIR]}] and store.compared == [tuple(str(r) for r in PAIR)]
    summary = result['explanation']['summary']
    assert summary.startswith('Selected A = Run 01 · Plan 1 and B = Run 02 · Plan 2 on the Compare page. A is Run 01 · Plan 1 and B is Run 02 · Plan 2.')
    assert 'Newly excluded: 0.008 mi², mostly by Wetlands (0.008 mi², added in B).' in summary, 'the same sentence as the Compare page'
    assert store.workspace['revision'] == 1, 'nothing on the map changed'


def test_latest_and_previous_follow_the_run_numbers():
    store = Runs()
    result, views = ask(store, [{'kind': 'select_runs', 'runs': ['previous', 'latest']}])
    assert views == [{'runs': [str(ROW_B['run_id']), str(ROW_C['run_id'])]}]
    assert result['explanation']['next_steps'] == ['Ask how the two runs differ']


def test_a_shared_run_name_asks_which_run():
    result, views = ask(Runs(), [{'kind': 'select_runs', 'runs': ['Plan 2', '1']}])
    assert result['status'] == 'needs_clarification' and views == []
    assert 'Several stored runs match "Plan 2": Run 03 · Plan 2 and Run 02 · Plan 2.' in result['explanation']['summary'], 'names, not IDs'


def test_a_question_without_two_runs_lists_the_latest():
    result, _ = ask(Runs(), [{'kind': 'compare_runs', 'focus': 'overview'}])
    assert result['status'] == 'needs_clarification'
    assert result['explanation']['summary'] == ('No two runs are selected for comparison, so nothing was compared. '
                                                'The latest runs are Run 03 · Plan 2, Run 02 · Plan 2 and Run 01 · Plan 1.')


def test_areas_and_why_answer_with_the_engine_numbers():
    store = Runs()
    result, _ = ask(store, [{'kind': 'compare_runs', 'focus': 'areas', 'order': 'losses'}], selected=PAIR)
    assert 'Largest losses of eligible area by county, B compared with A: Adams County −0.004 mi² (-50 percentage points).' in result['explanation']['summary']
    result, _ = ask(store, [{'kind': 'compare_runs', 'focus': 'why', 'area': 'Dane'}], selected=PAIR)
    summary = result['explanation']['summary']
    assert 'In Dane County: eligible area 0.008 mi² in A and 0.008 mi² in B (±0 mi²).' in summary, 'two cells each, still visible in mi²'
    assert 'Newly excluded: 0.004 mi², by Wetlands (0.004 mi², added in B).' in summary, 'only the cells in Dane County'


def test_view_changes_count_only_when_the_page_confirms_them():
    result, views = ask(Runs(), [{'kind': 'set_compare_view', 'mode': 'difference', 'area': 'Dane County'}], selected=PAIR)
    assert views == [{'mode': 'difference', 'focus': {'kind': 'county', 'geoid': '55025'}}]
    assert result['explanation']['summary'].endswith('Switched to the Difference view; zoomed both maps to Dane County.')
    result, _ = ask(Runs(), [{'kind': 'open_comparison_report'}], selected=PAIR)
    assert 'print it or save it as a PDF from there' in result['explanation']['summary'] and 'printed' not in result['explanation']['summary']
    result, _ = ask(Runs(), [{'kind': 'set_compare_view', 'mode': 'swipe'}], selected=PAIR, acknowledge=False)
    assert result['status'] == 'failed' and result['error']['code'] == 'validation_failed'


def test_map_changes_are_not_made_from_the_compare_page():
    store = Runs()
    result, _ = ask(store, [modify('Open Water', {'visible': False})])
    assert result['status'] == 'needs_clarification' and store.workspace['revision'] == 1
    assert result['explanation']['next_steps'] == ['Open the Map tab, then ask for the change there']
    result, _ = ask(store, [{'kind': 'compare_runs', 'focus': 'overview'}, modify('Open Water', {'visible': False})], selected=PAIR, page='map')
    assert result['status'] == 'ambiguous' and store.workspace['revision'] == 1


def test_the_interpreter_sees_the_runs_and_the_selected_pair_on_the_compare_page():
    from app.assistant.controller import run_staged
    from app.assistant.server_tools import ServerTools
    seen = {}
    tools = ServerTools('ws', 't', store=Runs(), page='compare', selected=[str(r) for r in PAIR])
    run_staged('Test', lambda request, context: seen.update(context) or {'clarification': 'x'}, tools.execute, approve)
    assert seen['page'] == 'compare' and seen['selected'] == [1, 2]
    assert [r['number'] for r in seen['runs']] == [3, 2, 1] and seen['runs'][0] == {
        'number': 3, 'name': 'Plan 2', 'scenario_version': 1, 'created': '2026-11-26', 'area': 'Wisconsin', 'inputs': 2}
