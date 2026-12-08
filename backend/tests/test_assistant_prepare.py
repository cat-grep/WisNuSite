"""Assistant preparation, repeated steps and layer descriptions: controller plus server tools on an in-memory store."""
from copy import deepcopy

import pytest
from fastapi import HTTPException
from app.assistant.contracts import ContractError, validate_intent
from app.assistant.controller import run_staged
from app.assistant.server_tools import ServerTools
from test_assistant_tools import ROADS, Store, approve

TX = {'id': 'w_tx', 'layer_id': 'd_tx', 'name': 'Transmission Network Voltage', 'visible': True, 'mode': 'reference', 'weight': 1.0,
      'invert': False, 'color': '#e69f00', 'opacity': 75, 'point_size': 6, 'line_width': 1}
DATASETS = {
    'd_tx': {'layer_id': 'd_tx', 'kind': 'dataset', 'name': 'Transmission Network Voltage', 'has_vector': True, 'raster_semantics': None,
             'geometry_type': 'line', 'overlay_ready': False, 'lineage': [], 'fields': [{'name': 'voltage', 'type': 'number'}, {'name': 'owner', 'type': 'text'}]},
    'd_slope': {'layer_id': 'd_slope', 'kind': 'dataset', 'name': 'Slope', 'has_vector': False, 'raster_semantics': 'values', 'geometry_type': None,
                'overlay_ready': False, 'lineage': [], 'fields': [{'name': 'pixel_value', 'type': 'number'}]},
    'd_roads_mask': {'layer_id': 'd_roads_mask', 'kind': 'dataset', 'name': 'Road proximity mask', 'has_vector': False, 'raster_semantics': 'mask',
                     'geometry_type': None, 'overlay_ready': True, 'lineage': [], 'fields': []},
}
THRESHOLD = {'tool': 'threshold', 'logic': 'AND', 'rules': [{'field': 'voltage', 'op': '>', 'value': 115}]}
BUFFER = {'tool': 'buffer', 'distance': 2, 'unit': 'km'}


class PrepareStore(Store):
    """Adds the catalog details and preparation jobs the real tools provide; outputs record their step like tools.run."""

    def __init__(self, fail_tool=None, record=None, **kwargs):
        super().__init__(**kwargs)
        self.workspace['spec']['layers'].append(deepcopy(TX))
        self.layers, self.jobs, self.submitted = deepcopy(DATASETS), {}, []
        self.fail_tool, self.record = fail_tool, record  # record(tool, params) can falsify what an output records

    def catalog(self):
        return [{k: v for k, v in l.items() if k != 'fields'} for l in self.layers.values()]

    def layer(self, layer_id):
        if layer_id not in self.layers:
            raise HTTPException(status_code=404, detail=f'Unknown layer: {layer_id}')
        return {k: v for k, v in self.layers[layer_id].items() if k != 'fields'}

    def detail(self, layer_id):
        self.layer(layer_id)
        return deepcopy(self.layers[layer_id])

    def info(self, layer_id):
        layer = self.detail(layer_id)
        steps = [{**s, 'source_available': True, 'source_changed': False} for s in layer['lineage']]
        origin = self.layers[layer['lineage'][0]['source_layer_id']] if layer['lineage'] else layer
        return {'layer': {'layer_id': layer_id, 'name': layer['name'], 'kind': layer['kind'], 'note': None}, 'steps': steps,
                'origin': {'layer_id': origin['layer_id'], 'name': origin['name'], 'publisher': 'HIFLD Open',
                           'source': {'text': 'https://example.org/tx', 'url': 'https://example.org/tx'},
                           'documentation': {'data_year': '2025', 'source_product': None, 'description': None, 'preprocessing': None, 'limitations': None}}}

    def start_tool(self, tool, source_id, params, key):
        source = self.layer(source_id)
        if tool in ('buffer', 'rasterize') and not source['has_vector']:
            raise HTTPException(status_code=422, detail=f'{tool} needs features')
        job_id = f'job-p{len(self.jobs) + 1}'
        self.submitted.append((tool, source_id, deepcopy(params), key))
        self.jobs[job_id] = {'job_id': job_id, 'status': 'queued', 'output': None, 'tool': tool, 'source': source_id, 'params': deepcopy(params)}
        return {k: v for k, v in self.jobs[job_id].items() if k in ('job_id', 'status', 'output')}

    def job(self, job_id):
        if job_id in self.jobs:
            j = self.jobs[job_id]
            if j['status'] == 'queued':
                j['status'] = 'running'
            elif j['status'] == 'running':
                if j['tool'] == self.fail_tool:
                    j.update(status='failed', error={'message': 'Injected tool failure'})
                else:
                    j.update(status='completed', output={'layer': self._make(j)})
            return {k: v for k, v in j.items() if k in ('job_id', 'status', 'output', 'error')}
        return super().job(job_id)

    def cancel(self, job_id):
        if job_id in self.jobs:
            self.cancelled_jobs.append(job_id)
            return {**self.jobs[job_id], 'cancel_requested': True}
        return super().cancel(job_id)

    def _make(self, j):
        source, layer_id = self.layers[j['source']], f'x_{len(self.layers)}'
        mask = j['tool'] == 'rasterize' or j['tool'] == 'threshold' and j['params']['input'] == 'raster'
        params = self.record(j['tool'], j['params']) if self.record else j['params']
        self.layers[layer_id] = {
            'layer_id': layer_id, 'kind': 'derived', 'name': f"{source['name']} · {j['tool']}", 'has_vector': not mask,
            'raster_semantics': 'mask' if mask else None, 'geometry_type': 'polygon' if j['tool'] == 'buffer' else source['geometry_type'],
            'overlay_ready': mask, 'fields': [] if mask else source['fields'],
            'lineage': [*source['lineage'], {'tool': j['tool'], 'source_layer_id': j['source'], 'source_name': source['name'], 'params': deepcopy(params)}]}
        return {k: v for k, v in self.layers[layer_id].items() if k != 'fields'}


def turn(store, actions, review_plan=approve, cancelled=lambda: False):
    tools = ServerTools('ws', 'turn-1', store=store, cancelled=cancelled, poll_wait_s=0, sleep=lambda s: None)
    return run_staged('Test', lambda request, context: {'actions': actions}, tools.execute, review_plan, cancelled, max_polls=4)


def prepare(*steps, source='Transmission Network Voltage', mode='reference'):
    return {'kind': 'prepare_layer', 'source': source, 'steps': list(steps), 'mode': mode}


def instance(store, layer_id):
    return next(l for l in store.workspace['spec']['layers'] if l['layer_id'] == layer_id)


def test_reviewed_chain_runs_in_order_with_an_automatic_grid_and_adds_only_the_result():
    store = PrepareStore()
    result = turn(store, [prepare(THRESHOLD, BUFFER, mode='exclude')])
    assert result['status'] == 'completed', result['explanation']['summary']
    assert [(t, s) for t, s, p, k in store.submitted] == [('threshold', 'd_tx'), ('buffer', 'x_3'), ('rasterize', 'x_4')]
    assert store.submitted[0][2] == {'input': 'vector', 'logic': 'AND', 'rules': [{'field': 'voltage', 'op': '>', 'value': 115}]}
    assert len({k for t, s, p, k in store.submitted}) == 3, 'one idempotency key per job'
    changes = result['review']['changes']
    assert [c['operation'] for c in changes] == ['threshold', 'buffer', 'rasterize', 'add_layer']
    assert changes[0]['input_name'] == 'Transmission Network Voltage' and changes[1]['input'] == 'previous step'
    assert changes[2]['automatic'] is True and changes[1]['label'] == 'Buffer: 2 km'
    added = store.workspace['spec']['layers'][0]
    assert added['layer_id'] == 'x_5' and added['mode'] == 'exclude' and len(store.workspace['spec']['layers']) == 4
    e = result['explanation']
    assert [o['layer_id'] for o in e['outputs_retained']] == ['x_3', 'x_4', 'x_5']
    assert 'Prepared from Transmission Network Voltage' in e['summary'] and 'Threshold: voltage > 115' in e['summary']
    assert 'added as a new exclude layer' in e['summary']


def test_nothing_is_prepared_before_approval():
    store = PrepareStore()
    result = turn(store, [prepare(THRESHOLD)], review_plan=lambda review: {**approve(review), 'decision': 'reject'})
    assert result['status'] == 'plan_rejected' and store.submitted == []


@pytest.mark.parametrize('steps,reason', [
    ([{'tool': 'threshold', 'logic': 'AND', 'rules': [{'field': 'kv', 'op': '>', 'value': 115}]}], None),
    ([{'tool': 'threshold', 'logic': 'AND', 'rules': [{'field': 'owner', 'op': '>', 'value': 3}]}], 'value_type'),
    ([BUFFER], 'needs_features'),
])
def test_grounding_refuses_what_the_tools_could_not_do(steps, reason):
    store = PrepareStore()
    source = 'Slope' if reason == 'needs_features' else 'Transmission Network Voltage'
    result = turn(store, [prepare(*steps, source=source)])
    assert result['status'] == 'needs_clarification' and store.submitted == []
    cause = result['explanation']['cause']
    if reason:
        assert cause['reason'] == reason
    else:
        assert cause['target_kind'] == 'field' and [f['id'] for f in cause['available']] == ['voltage', 'owner']
        assert 'voltage' in result['explanation']['summary'] + ' '.join(result['explanation']['next_steps'])


def test_a_raster_threshold_reads_the_cell_value_and_needs_no_grid_step():
    store = PrepareStore()
    result = turn(store, [prepare({'tool': 'threshold', 'logic': 'AND', 'rules': [{'field': 'value', 'op': '>=', 'value': 12}]}, source='Slope')])
    assert result['status'] == 'completed'
    assert store.submitted == [('threshold', 'd_slope', {'input': 'raster', 'logic': 'AND', 'rules': [{'field': 'pixel_value', 'op': '>=', 'value': 12}]},
                                store.submitted[0][3])]


def test_distance_limit_and_combining_a_description_are_clarified():
    with pytest.raises(ContractError) as error:
        validate_intent({'actions': [prepare({'tool': 'buffer', 'distance': 70, 'unit': 'mi'})]})
    assert error.value.code == 'needs_clarification' and error.value.details['reason'] == 'distance_limit'
    with pytest.raises(ContractError) as error:
        validate_intent({'actions': [{'kind': 'describe_layer', 'instance': 'Slope'}, {'kind': 'modify_layer', 'instance': 'Slope', 'changes': {'visible': False}}]})
    assert error.value.code == 'ambiguous'


def test_a_failed_step_reports_the_layers_that_already_exist():
    store = PrepareStore(fail_tool='buffer')
    result = turn(store, [prepare(THRESHOLD, BUFFER)])
    e = result['explanation']
    assert result['status'] == 'failed' and [t for t, *_ in store.submitted] == ['threshold', 'buffer']
    assert len(store.workspace['spec']['layers']) == 3, 'nothing was added to the map'
    assert 'The buffer step (job job-p2) failed and produced no layer' in e['summary'] and 'Injected tool failure' in e['summary']
    assert 'kept in Prepared layers' in e['summary'] and 'x_3' in e['summary'] and 'The map is unchanged.' in e['summary']
    assert [o['layer_id'] for o in e['outputs_retained']] == ['x_3']


def test_an_output_that_records_other_settings_is_not_used():
    store = PrepareStore(record=lambda tool, params: {**params, 'distance': 5} if tool == 'buffer' else params)
    result = turn(store, [prepare(THRESHOLD, BUFFER)])
    assert result['status'] == 'failed' and result['error']['code'] == 'validation_failed'
    assert 'does not record the approved settings' in result['explanation']['summary']
    assert [t for t, *_ in store.submitted] == ['threshold', 'buffer'] and len(store.workspace['spec']['layers']) == 3


def test_cancel_during_a_step_stops_the_running_job():
    store, asked = PrepareStore(), {'n': 0}

    def cancelled():
        return bool(store.submitted)
    result = turn(store, [prepare(THRESHOLD)], cancelled=cancelled)
    assert result['status'] == 'cancellation_requested' and store.cancelled_jobs == ['job-p1']


def prepared_on_map(store):
    """A buffer → grid chain on the map, made by an earlier turn."""
    turn(store, [prepare(THRESHOLD, BUFFER)])
    store.workspace['spec']['layers'][0].update(name='Lines criterion', mode='add', weight=3.0)
    store.submitted.clear()
    return deepcopy(store.workspace['spec']['layers'][0])


def test_a_repeated_step_runs_again_with_the_later_steps_and_switches_the_layer():
    store = PrepareStore()
    before = prepared_on_map(store)
    result = turn(store, [{'kind': 'redo_step', 'instance': 'Lines criterion', 'step': 'buffer', 'changes': {'distance': 3}}])
    assert result['status'] == 'completed', result['explanation']['summary']
    assert [(t, s, p) for t, s, p, k in store.submitted] == [('buffer', 'x_3', {'distance': 3, 'unit': 'km'}), ('rasterize', 'x_6', {'all_touched': False})]
    after = store.workspace['spec']['layers'][0]
    assert after['layer_id'] == 'x_7' and {**after, 'layer_id': before['layer_id']} == before, 'every other setting stays'
    assert [c['operation'] for c in result['review']['changes']] == ['buffer', 'rasterize', 'set_source']
    assert 'Lines criterion now uses' in result['explanation']['summary'] and 'x_7' in result['explanation']['summary']
    assert 'x_5' in store.layers, 'the previous layer stays in the catalog'


@pytest.mark.parametrize('action,reason', [
    ({'kind': 'redo_step', 'instance': 'Lines criterion', 'step': 'buffer', 'changes': {'distance': 2}}, 'unchanged'),
    ({'kind': 'redo_step', 'instance': 'Road proximity mask', 'step': 'buffer', 'changes': {'distance': 2}}, 'not_prepared'),
    ({'kind': 'redo_step', 'instance': 'Lines criterion', 'step': 'rasterize', 'changes': {'all_touched': 'yes'}}, None),
])
def test_repeating_needs_a_real_change_to_a_recorded_step(action, reason):
    store = PrepareStore()
    prepared_on_map(store)
    if reason is None:
        with pytest.raises(ContractError):
            validate_intent({'actions': [action]})
        return
    result = turn(store, [action])
    assert result['status'] == 'needs_clarification' and result['explanation']['cause']['reason'] == reason and store.submitted == []


def test_a_description_reads_the_record_without_review_or_writes():
    store = PrepareStore()
    prepared_on_map(store)
    revision = store.workspace['revision']

    def no_review(review):
        raise AssertionError('a description needs no approval')
    result = turn(store, [{'kind': 'describe_layer', 'instance': 'Lines criterion'}], review_plan=no_review)
    summary = result['explanation']['summary']
    assert result['status'] == 'completed' and store.workspace['revision'] == revision and store.submitted == []
    assert 'Lines criterion (catalog layer' in summary and 'prepared from Transmission Network Voltage in 3 steps' in summary
    assert '1. Threshold: voltage > 115 on Transmission Network Voltage' in summary and 'Buffer: 2 km' in summary
    assert 'Source: HIFLD Open, https://example.org/tx.' in summary and 'Data year: 2025.' in summary
    imported = turn(store, [{'kind': 'describe_layer', 'instance': ROADS['name']}], review_plan=no_review)
    assert 'Road proximity mask is an imported dataset' in imported['explanation']['summary']


def test_the_interpreter_sees_the_field_names_of_the_map_layers():
    store, seen = PrepareStore(), {}
    tools = ServerTools('ws', 'turn-1', store=store, poll_wait_s=0, sleep=lambda s: None)

    def interpret(request, context):
        seen.update(context)
        return {'clarification': 'Which field?'}
    run_staged('Keep lines above 115 kV', interpret, tools.execute, approve)
    assert seen['layer_fields'] == {'d_tx': {'voltage': 'number', 'owner': 'text'}}, 'feature layers only, number and text fields'


@pytest.mark.parametrize('request_text,target,asked', [
    ('Hide Major Roads.', 'w_a', True),                 # two instances answer to the name the user used
    ('Hide w_a.', 'w_a', False),                        # the user wrote the ID
    ('Hide the second roads layer.', 'w_a', True),      # a paraphrase: the item's own name is shared
    ('Hide Open Water.', 'w_water', False),             # unique name
])
def test_an_id_the_user_never_wrote_cannot_settle_an_ambiguous_name(request_text, target, asked):
    from app.assistant.contracts import ground
    roads = {'layer_id': 'd_roads', 'name': 'Major Roads'}
    layers = {'w_a': {'id': 'w_a', **roads}, 'w_b': {'id': 'w_b', **roads}, 'w_water': {'id': 'w_water', 'layer_id': 'd_water', 'name': 'Open Water'}}
    intent = {'actions': [{'kind': 'modify_layer', 'instance': target, 'changes': {'visible': False}}]}
    context = {'workspace': {'layers': layers}}
    if not asked:
        assert ground(intent, context, [], {}, request=request_text)[0]['instance_id'] == target
        return
    with pytest.raises(ContractError) as error:
        ground(intent, context, [], {}, request=request_text)
    assert error.value.code == 'needs_clarification' and [m['id'] for m in error.value.details['matches']] == ['w_a', 'w_b']


def test_a_name_the_user_qualified_settles_it():
    from app.assistant.contracts import ground
    from app.assistant.server_tools import municipality_entries
    places = municipality_entries([{'geoid': '1', 'name': 'Lincoln', 'kind': 'town', 'county': 'Adams'},
                                   {'geoid': '2', 'name': 'Lincoln', 'kind': 'town', 'county': 'Polk'}])
    intent = {'actions': [{'kind': 'set_scope', 'scope_kind': 'municipality', 'areas': ['1']}]}
    context = {'workspace': {'layers': {}, 'scenario_id': None}}
    assert ground(intent, context, [], {'municipalities': places}, request='Use the Town of Lincoln in Adams County')[0]['ids'] == ['1']
    with pytest.raises(ContractError):
        ground(intent, context, [], {'municipalities': places}, request='Use Lincoln as the analysis area')
