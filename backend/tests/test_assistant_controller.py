"""Controller contracts with an in-memory tool host. The full v2 suite runs through the stdio bridge (npm run eval:staged-offline)."""
import io
import json
from copy import deepcopy

import pytest
from app.assistant import bridge
from app.assistant.contracts import ContractError, validate_intent
from app.assistant.controller import run_staged
from app.assistant.values import UNDEF, equal, stable, text

LAYERS = {'w_roads': {'id': 'w_roads', 'layer_id': 'd_roads', 'name': 'Major Roads', 'visible': True, 'mode': 'reference', 'weight': 1,
                      'invert': False, 'color': '#8299a9', 'opacity': 75, 'point_size': 6, 'line_width': 1},
          'w_water': {'id': 'w_water', 'layer_id': 'd_water', 'name': 'Open Water', 'visible': True, 'mode': 'add', 'weight': 2,
                      'invert': False, 'color': '#3366cc', 'opacity': 60, 'point_size': 6, 'line_width': 1}}
SETTERS = {'set_enabled', 'set_style', 'set_weight', 'set_mode', 'set_invert'}


class Host:
    def __init__(self, fail_on=None):
        self.workspace = {'scenario_id': None, 'saved_version': None, 'dirty': False, 'scope': {'kind': 'state', 'ids': ['55']},
                          'layers': deepcopy(LAYERS), 'order': list(LAYERS)}
        self.fail_on, self.ops = fail_on, []

    def execute(self, op):
        self.ops.append(op['name'])
        if op['name'] == self.fail_on:
            return {'ok': False, 'error': {'code': 'injected_failure', 'message': 'Injected failure'}}
        if op['name'] == 'get_workspace':
            return {'ok': True, 'context': {'workspace': deepcopy(self.workspace), 'ui': {'shown_run': None, 'active_job': None}}}
        if op['name'] in SETTERS:
            self.workspace['layers'][op['target']].update(op['args'])
            self.workspace['dirty'] = True
            return {'ok': True}
        raise AssertionError('unexpected tool ' + op['name'])


def approve(review):
    return {'review_id': review['review_id'], 'digest': review['digest'], 'decision': 'approve'}


def run(host, actions, review_plan=approve, **kw):
    return run_staged('Test request', lambda request, context: {'actions': actions}, host.execute, review_plan, **kw)


def modify(instance, changes):
    return {'kind': 'modify_layer', 'instance': instance, 'changes': changes}


def test_approved_change_is_applied_and_explained_from_observation():
    host = Host()
    result = run(host, [modify('Major Roads', {'visible': False})])
    assert result['status'] == 'completed' and host.workspace['layers']['w_roads']['visible'] is False
    e = result['explanation']
    assert e['summary'].startswith('Done: Major Roads visibility: shown → hidden.') and 'next overlay' in e['visibility_note']
    assert [s['stage'] for s in result['events']][:2] == ['Understand', 'Ground'] and 'partial_changes_retained' not in e


def test_no_write_without_matching_approval():
    for review_plan, code in [(None, 'awaiting_plan_confirmation'), (lambda r: {**approve(r), 'digest': 'other'}, 'awaiting_plan_confirmation'),
                              (lambda r: {**approve(r), 'decision': 'reject'}, 'plan_rejected')]:
        host = Host()
        result = run(host, [modify('Major Roads', {'opacity': 30})], review_plan)
        assert result['error']['code'] == code and host.workspace['layers'] == LAYERS and 'set_style' not in host.ops


def test_partial_failure_reports_what_stayed_applied():
    host = Host(fail_on='set_style')
    result = run(host, [modify('Major Roads', {'visible': False}), modify('Open Water', {'opacity': 30})])
    e = result['explanation']
    assert result['status'] == 'failed' and e['partial_changes_retained'] is True
    assert 'Still in effect: Major Roads visibility: shown → hidden. Nothing was rolled back.' in e['summary']
    assert 'Not applied: Open Water opacity: 60% → 30%.' in e['summary']


def test_concurrent_edit_stops_before_any_write():
    host = Host()

    def review_plan(review):
        host.workspace['layers']['w_water']['weight'] = 7
        return approve(review)

    result = run(host, [modify('Major Roads', {'weight': 3})], review_plan)
    assert result['status'] == 'stale_workspace' and host.workspace['layers']['w_roads']['weight'] == 1
    assert '(Open Water weight: 2 → 7)' in result['explanation']['summary']


def test_unknown_name_lists_candidates_and_cancel_stops():
    result = run(Host(), [modify('Railways', {'visible': False})])
    assert result['status'] == 'needs_clarification' and 'Major Roads (w_roads) and Open Water (w_water)' in result['explanation']['next_steps'][0]
    host = Host()
    assert run(host, [modify('Major Roads', {'visible': False})], cancelled=lambda: True)['status'] == 'cancelled' and host.ops == []


@pytest.mark.parametrize('intent', [{'actions': [{'kind': 'delete_database'}]}, {'actions': [{'kind': 'run', 'show_result': True, 'target': 'x'}]},
                                    {'actions': [modify('x', {'weight': '3'})]}, {'actions': [modify('x', {'visible': 1})]},
                                    {'actions': [modify('x', {'color': '#abcdef\n'})]}, {'actions': [modify('a', {'weight': 1}), modify('a', {'weight': 2})]}])
def test_invalid_intents_are_rejected(intent):
    with pytest.raises(ContractError):
        validate_intent(intent)


def test_javascript_value_semantics():
    assert not equal(True, 1) and equal({'a': [1, 2.0]}, {'a': [1, 2]}) and not equal(UNDEF, None)
    assert text(4.0) == '4' and text(0.35) == '0.35' and text(UNDEF) == 'undefined'
    assert stable({'b': 1.0, 'a': {'d': UNDEF, 'c': 'é'}}) == '{"a":{"c":"é"},"b":1}'


def test_bridge_protocol_relays_host_calls():
    host, answers = Host(), []
    inbox = [json.dumps({'op': 'run', 'request': 'Hide roads', 'has_review': True, 'aborted': False})]

    def write(line):
        message = json.loads(line)
        if 'done' in message:
            answers.append(message['done'])
            return
        arg = message['arg']
        value = ({'actions': [modify('Major Roads', {'visible': False})]} if message['call'] == 'interpret'
                 else host.execute(arg) if message['call'] == 'execute' else approve(arg))
        inbox.append(json.dumps({'value': value, 'aborted': False}))

    bridge.serve(lambda: inbox.pop(0), write)
    assert answers[0]['status'] == 'completed' and host.workspace['layers']['w_roads']['visible'] is False
    out = io.StringIO()
    bridge.serve(io.StringIO(json.dumps({'op': 'validate_intent', 'intent': {'actions': []}}) + '\n').readline, out.write)
    assert json.loads(out.getvalue())['contract_error']['code'] == 'invalid_intent'
