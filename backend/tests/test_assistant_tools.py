"""Controller plus server tools on an isolated in-memory store: drafts, catalog, jobs and runs without a database."""
from copy import deepcopy

import pytest
from fastapi import HTTPException
from app import workspaces
from app.assistant.controller import run_staged
from app.assistant.server_tools import ServerTools, municipality_entries

ROADS = {'id': 'w_roads', 'layer_id': 'd_roads_mask', 'name': 'Road proximity mask', 'visible': True, 'mode': 'add', 'weight': 2.0,
         'invert': False, 'color': '#bf8751', 'opacity': 75, 'point_size': 6, 'line_width': 1}
WATER = {'id': 'w_water', 'layer_id': 'd_water', 'name': 'Open Water', 'visible': True, 'mode': 'reference', 'weight': 1.0,
         'invert': False, 'color': '#74a58d', 'opacity': 75, 'point_size': 6, 'line_width': 1}
SCENARIO = '6f1c2a4e-0d55-4c3e-9a6b-2b8f3e7d1a90'
SPEC = {'scope': {'kind': 'state', 'ids': ['55']}, 'layers': [ROADS, WATER]}
CATALOG = {'d_roads_mask': {'layer_id': 'd_roads_mask', 'name': 'Road proximity mask', 'overlay_ready': True},
           'd_water': {'layer_id': 'd_water', 'name': 'Open Water', 'overlay_ready': False},
           'd_slope': {'layer_id': 'd_slope', 'name': 'Slope', 'overlay_ready': False}}
RUN = {'run_id': 'run-1', 'summary': {'cells': {'in_scope': 10, 'eligible': 7, 'excluded': 2, 'no_data': 1}, 'max_score': 2.0, 'max_possible': 2.0,
                                      'distribution': [{'score': 0.0, 'cells': 3}, {'score': 2.0, 'cells': 4}]}}


class Store:
    """One workspace draft based on saved version 2 of SCENARIO, plus a scripted overlay job."""

    def __init__(self, dirty=False, job_steps=('running', 'completed')):
        spec = deepcopy(SPEC)
        if dirty:
            spec['layers'][0]['weight'] = 5.0
        self.workspace = {'workspace_id': 'ws', 'revision': 1, 'name': 'Plan A', 'spec': spec, 'scenario_id': SCENARIO, 'base_version': 2}
        self.job_steps, self.started, self.cancelled_jobs, self.before_write = list(job_steps), [], [], None
        self.current_job = None

    def read_workspace(self, workspace_id):
        return deepcopy(self.workspace)

    def write_workspace(self, workspace_id, body):
        if self.before_write:
            self.before_write(self)
        body = workspaces.WorkspaceUpdate.model_validate(body)
        if body.revision != self.workspace['revision']:
            raise HTTPException(status_code=409, detail={'message': 'stale', 'current_revision': self.workspace['revision']})
        self.workspace.update(spec=body.spec.model_dump(), revision=body.revision + 1)
        return {'workspace_id': workspace_id, 'revision': self.workspace['revision']}

    def browser_edit(self, layer, **fields):
        next(l for l in self.workspace['spec']['layers'] if l['id'] == layer).update(fields)
        self.workspace['revision'] += 1

    def saved_version(self, scenario_id, version):
        assert (scenario_id, version) == (SCENARIO, 2)
        return {'name': 'Plan A', 'spec': deepcopy(SPEC)}

    def catalog(self):
        return list(CATALOG.values())

    def layer(self, layer_id):
        if layer_id not in CATALOG:
            raise HTTPException(status_code=404, detail=f'Unknown layer: {layer_id}')
        return CATALOG[layer_id]

    def detail(self, layer_id):
        return self.layer(layer_id)  # these layers have no feature fields

    def boundaries(self):
        return {'counties': [{'id': '55025', 'name': 'Dane County', 'aliases': ['Dane']}], 'municipalities': []}

    def start_overlay(self, scenario_id, version, key):
        self.started.append((scenario_id, version, key))
        self.current_job = {'job_id': 'job-1', 'status': 'queued', 'output': None}
        return dict(self.current_job)

    def job(self, job_id):
        if self.current_job['status'] not in ('completed', 'failed', 'cancelled') and self.job_steps:
            self.current_job['status'] = self.job_steps.pop(0)
            if self.current_job['status'] == 'completed':
                self.current_job['output'] = {'run_id': 'run-1'}
        return dict(self.current_job)

    def cancel(self, job_id):
        self.cancelled_jobs.append(job_id)
        return {**self.current_job, 'cancel_requested': True}

    def run(self, run_id):
        if run_id != 'run-1':
            raise HTTPException(status_code=404, detail='Unknown run')
        return deepcopy(RUN)


def approve(review):
    return {'review_id': review['review_id'], 'digest': review['digest'], 'decision': 'approve'}


def turn(store, actions, review_plan=approve, cancelled=lambda: False, **tool_options):
    tools = ServerTools('ws', 'turn-1', store=store, cancelled=cancelled, poll_wait_s=0, sleep=lambda s: None, **tool_options)
    return run_staged('Test', lambda request, context: {'actions': actions}, tools.execute, review_plan, cancelled, max_polls=4)


def modify(instance, changes):
    return {'kind': 'modify_layer', 'instance': instance, 'changes': changes}


RUN_ACTION = {'kind': 'run', 'show_result': True}


def test_approved_edit_writes_the_draft_with_compare_and_swap():
    store = Store()
    result = turn(store, [modify('Open Water', {'visible': False})])
    assert result['status'] == 'completed' and store.workspace['revision'] == 2
    assert store.workspace['spec']['layers'][1]['visible'] is False
    assert result['explanation']['summary'].startswith('Done: Open Water visibility: shown → hidden.')


def test_added_layer_matches_a_manual_add():
    store = Store()
    result = turn(store, [{'kind': 'add_layer', 'dataset': 'Slope', 'mode': 'reference'}])
    added = store.workspace['spec']['layers'][0]
    assert result['status'] == 'completed' and added['layer_id'] == 'd_slope' and added['color'] == '#D55E00'  # PALETTE[2]
    assert [l['id'] for l in store.workspace['spec']['layers'][1:]] == ['w_roads', 'w_water']


def test_rejected_plan_writes_nothing():
    store = Store()
    result = turn(store, [modify('Open Water', {'opacity': 30})], lambda r: {**approve(r), 'decision': 'reject'})
    assert result['status'] == 'plan_rejected' and store.workspace['revision'] == 1


def test_browser_edit_while_reviewing_stops_the_plan():
    store = Store()

    def review_plan(review):
        store.browser_edit('w_water', opacity=40)
        return approve(review)

    result = turn(store, [modify('Open Water', {'visible': False})], review_plan)
    assert result['status'] == 'stale_workspace' and store.workspace['spec']['layers'][1] == {**WATER, 'opacity': 40}
    assert 'Open Water opacity: 75% → 40%' in result['explanation']['summary']


def test_browser_edit_racing_a_write_is_never_overwritten():
    store = Store()
    store.before_write = lambda s: (setattr(s, 'before_write', None), s.browser_edit('w_water', opacity=40))
    result = turn(store, [modify('Open Water', {'visible': False})])
    assert result['status'] == 'stale_workspace' and store.workspace['spec']['layers'][1] == {**WATER, 'opacity': 40}
    assert result['explanation']['changes_retained'] == [] and 'Open Water opacity: 75% → 40%' in result['explanation']['summary']


def test_partial_failure_keeps_the_first_edit_and_says_so():
    store = Store()
    result = turn(store, [modify('Open Water', {'visible': False}), modify('Road proximity mask', {'opacity': 37.5})])
    e = result['explanation']
    assert result['status'] == 'failed' and store.workspace['spec']['layers'][1]['visible'] is False
    assert e['partial_changes_retained'] is True and 'Nothing was rolled back' in e['summary']
    assert 'Not applied: Road proximity mask opacity: 75% → 37.5%.' in e['summary']


def test_overlay_runs_after_confirmation_and_is_shown_when_the_map_acknowledges():
    store, shown = Store(), []
    result = turn(store, [RUN_ACTION], confirm_run=lambda args: True, display=lambda run_id: shown.append(run_id) or True)
    assert result['status'] == 'completed' and shown == ['run-1'] and store.started == [(SCENARIO, 2, 'assistant-turn-1-run')]
    summary = result['explanation']['summary']
    assert '3 scored cells have a score of 0. Highest score: 2 of 2 possible.' in summary and "project's PostGIS" in summary


def test_run_needs_confirmation_and_an_acknowledged_display():
    store = Store()
    assert turn(store, [RUN_ACTION])['status'] == 'awaiting_confirmation' and store.started == []
    result = turn(Store(), [RUN_ACTION], confirm_run=lambda args: True)
    assert result['error']['code'] == 'display_unacknowledged' and result['explanation']['outputs_retained'] == [{'run_id': 'run-1', 'shown_on_map': False}]


def test_cancel_during_overlay_requests_job_cancellation():
    store, flag = Store(job_steps=('running', 'running', 'running')), {'on': False}
    original = store.start_overlay

    def start(*a):
        flag['on'] = True  # the user presses Stop right after submission
        return original(*a)

    store.start_overlay = start
    result = turn(store, [RUN_ACTION], cancelled=lambda: flag['on'], confirm_run=lambda args: True)
    assert result['status'] == 'cancellation_requested' and store.cancelled_jobs == ['job-1']
    assert 'not confirmed that it stopped' in result['explanation']['summary']


@pytest.mark.parametrize('dirty,actions,reason', [(True, [RUN_ACTION], 'dirty'),
                                                  (False, [modify('Open Water', {'visible': False}), RUN_ACTION], 'changes_and_run')])
def test_unsaved_changes_ask_for_a_save_before_any_write(dirty, actions, reason):
    store = Store(dirty=dirty)
    result = turn(store, actions, confirm_run=lambda args: True, display=lambda run_id: True)
    assert result['status'] == 'unsaved_changes' and result['explanation']['cause']['reason'] == reason
    assert store.workspace['revision'] == 1 and store.started == [] and 'save' in result['explanation']['next_steps'][-1].lower()


def test_unprepared_input_blocks_the_run():
    store = Store()
    store.workspace['spec']['layers'][1]['mode'] = 'exclude'
    store.saved_version = lambda sid, v: {'name': 'Plan A', 'spec': deepcopy(store.workspace['spec'])}
    result = turn(store, [RUN_ACTION], confirm_run=lambda args: True)
    assert result['status'] == 'failed' and result['error']['code'] == 'preparation_required' and 'Prepare Open Water' in result['explanation']['next_steps'][0]


def test_scope_by_county_alias_and_municipality_names():
    store = Store()
    result = turn(store, [{'kind': 'set_scope', 'scope_kind': 'county', 'areas': ['Dane']}])
    assert result['status'] == 'completed' and store.workspace['spec']['scope'] == {'kind': 'county', 'ids': ['55025']}
    rows = [{'geoid': '1', 'name': 'Lincoln', 'kind': 'town', 'county': 'Adams'}, {'geoid': '2', 'name': 'Lincoln', 'kind': 'town', 'county': 'Eau_Claire'},
            {'geoid': '3', 'name': 'Madison', 'kind': 'city', 'county': 'Dane'}]
    assert municipality_entries(rows) == [
        {'id': '1', 'name': 'Town of Lincoln, Adams County', 'aliases': ['Town of Lincoln', 'Lincoln']},
        {'id': '2', 'name': 'Town of Lincoln, Eau Claire County', 'aliases': ['Town of Lincoln', 'Lincoln']},
        {'id': '3', 'name': 'City of Madison', 'aliases': ['Madison']}]


def test_tools_reject_unexposed_operations_and_foreign_jobs():
    tools = ServerTools('ws', 't', store=Store())
    assert tools.execute({'name': 'delete_scenario', 'args': {}})['error']['code'] == 'forbidden_operation'
    assert tools.execute({'name': 'set_enabled', 'target': 'w_water', 'args': {'visible': False, 'extra': 1}})['error']['code'] == 'invalid_argument'
    assert tools.execute({'name': 'cancel_task', 'target': 'someone-elses-job', 'args': {}})['error']['code'] == 'not_found'
