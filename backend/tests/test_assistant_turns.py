"""Assistant turns in background threads, answered like the browser answers them; in-memory store, no database."""
import time
import uuid

import pytest
from fastapi import HTTPException
from app.assistant import interpreter, turns
from test_assistant_tools import Store, modify

RUN_ACTION = {'kind': 'run', 'show_result': True}


def start(store, actions, **kw):
    interpret = kw.pop('interpret', lambda request, context, history: {'actions': actions})
    return turns.start(str(uuid.uuid4()), 'Test', interpret=interpret,
                       tool_options={'store': store, 'poll_wait_s': 0, 'sleep': lambda s: None}, **kw)['turn_id']


def until(turn_id, predicate, timeout=5):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        public = turns.get(turn_id).public()
        if predicate(public):
            return public
        time.sleep(0.01)
    raise AssertionError(f'turn never reached the expected state: {public}')


def waiting(kind):
    return lambda t: t['waiting_for'] == kind


def finished(t):
    return t['state'] == 'finished'


def decide(public, decision='approve'):
    review = public['review']
    return {'review_id': review['review_id'], 'digest': review['digest'], 'decision': decision}


def test_approved_turn_writes_after_the_review_answer():
    store = Store()
    turn = start(store, [modify('Open Water', {'visible': False})])
    public = until(turn, waiting('review'))
    assert public['state'] == 'waiting' and store.workspace['revision'] == 1
    assert public['review']['changes'][0]['after'] == {'visible': False}
    turns.respond(turn, 'review', decide(public))
    result = until(turn, finished)['result']
    assert result['status'] == 'completed' and store.workspace['revision'] == 2
    assert result['explanation']['summary'].startswith('Done: Open Water visibility')


@pytest.mark.parametrize('answer,status', [('reject', 'plan_rejected'), ('cancel', 'cancelled')])
def test_rejected_or_cancelled_review_writes_nothing(answer, status):
    store = Store()
    turn = start(store, [modify('Open Water', {'visible': False})])
    public = until(turn, waiting('review'))
    turns.cancel(turn) if answer == 'cancel' else turns.respond(turn, 'review', decide(public, 'reject'))
    assert until(turn, finished)['result']['status'] == status and store.workspace['revision'] == 1


def test_unanswered_review_expires_without_acting(monkeypatch):
    monkeypatch.setitem(turns.WAIT_S, 'review', 0.05)
    store = Store()
    turn = start(store, [modify('Open Water', {'visible': False})])
    assert until(turn, finished)['result']['status'] == 'cancelled' and store.workspace['revision'] == 1


def test_one_active_turn_per_workspace_and_answers_must_match_the_wait():
    store, workspace = Store(), str(uuid.uuid4())
    options = {'store': store, 'poll_wait_s': 0}
    first = turns.start(workspace, 'Test', interpret=lambda *a: {'actions': [modify('Open Water', {'visible': False})]}, tool_options=options)['turn_id']
    until(first, waiting('review'))
    with pytest.raises(HTTPException) as error:
        turns.start(workspace, 'Again', interpret=lambda *a: {'actions': []}, tool_options=options)
    assert error.value.status_code == 409
    with pytest.raises(HTTPException) as error:
        turns.respond(first, 'run_confirmation', {'approved': True})
    assert error.value.status_code == 409
    turns.cancel(first)
    until(first, finished)


def test_overlay_turn_waits_for_run_confirmation_and_display_acknowledgement():
    store = Store()
    turn = start(store, [RUN_ACTION])
    turns.respond(turn, 'review', decide(until(turn, waiting('review'))))
    confirmation = until(turn, waiting('run_confirmation'))['run_confirmation']
    assert confirmation['action'] == 'run_current_snapshot' and store.started == []
    turns.respond(turn, 'run_confirmation', {'approved': True})
    public = until(turn, waiting('display'))
    assert public['display'] == {'run_id': 'run-1'} and public['job_id'] == 'job-1'
    turns.respond(turn, 'display', {'run_id': 'run-1', 'shown': True})
    result = until(turn, finished)['result']
    assert result['status'] == 'completed' and result['explanation']['outputs_retained'] == [{'run_id': 'run-1', 'shown_on_map': True}]


def test_declined_run_confirmation_submits_nothing():
    store = Store()
    turn = start(store, [RUN_ACTION])
    turns.respond(turn, 'review', decide(until(turn, waiting('review'))))
    until(turn, waiting('run_confirmation'))
    turns.respond(turn, 'run_confirmation', {'approved': False})
    assert until(turn, finished)['result']['status'] == 'awaiting_confirmation' and store.started == []


def test_interpreter_errors_are_explained():
    def limited(request, context, history):
        raise interpreter.AssistantError('daily_limit', 'The assistant reached its daily usage limit; try again after 00:00 UTC')

    result = until(start(Store(), [], interpret=limited), finished)['result']
    assert result['error']['code'] == 'daily_limit' and 'daily usage limit' in result['explanation']['summary']


def test_a_stopped_gateway_says_to_start_it_not_to_rephrase():
    def down(request, context, history):
        raise interpreter.AssistantError('gateway_unavailable', 'The model gateway is not reachable; not retried')

    result = until(start(Store(), [], interpret=down), finished)['result']
    assert result['explanation']['next_steps'][0].startswith('Start the model gateway')


def test_fixture_mode_and_disabled_assistant(monkeypatch):
    assert turns.fixture_interpret('{"actions": []}', {}, []) == {'actions': []}
    assert 'clarification' in turns.fixture_interpret('hide roads', {}, [])
    assert turns.interpreter_for({'ASSISTANT_INTERPRETER': 'fixture'}) is turns.fixture_interpret
    assert turns.interpreter_for({}) is None and turns.status({'ASSISTANT_INTERPRETER': 'fixture'})['mode'] == 'fixture'
    monkeypatch.setattr(turns, 'interpreter_for', lambda: None)
    with pytest.raises(HTTPException) as error:
        turns.start(str(uuid.uuid4()), 'Hide roads')
    assert error.value.status_code == 503
