"""Assistant turns: the controller runs in a background thread and pauses for the browser.

A turn waits at four points, each answered through the API: the plan review (human
approval bound to review_id and digest), the Run confirmation, the acknowledgement
that a finished run is actually shown on the map, and the acknowledgement that the
Compare page shows the requested runs, view or report preview. A cancel request wakes any wait and
reaches the controller's next check. Turns live in this process only (one API worker);
the workspace draft and jobs they touch are in the database.
"""
import json
import os
import threading
import time
import uuid

from fastapi import HTTPException

from . import interpreter
from .contracts import ContractError
from .controller import run_staged
from .explain import OPS
from .server_tools import ServerTools
from .values import plain

WAIT_S = {'review': 15 * 60, 'run_confirmation': 15 * 60, 'display': 60, 'compare_view': 60}
KEEP_FINISHED_S = 60 * 60
_turns = {}
_lock = threading.Lock()


def fixture_interpret(request, context, history):
    """Test mode (ASSISTANT_INTERPRETER=fixture): the request text is the intent JSON. Never enabled by default."""
    try:
        intent = json.loads(request)
    except ValueError:
        return {'clarification': 'Test mode expects a JSON intent such as {"actions": [...]}.'}
    return intent if isinstance(intent, dict) else {'clarification': 'Test mode expects a JSON object.'}


def interpreter_for(env=None):
    env = os.environ if env is None else env
    if env.get('ASSISTANT_INTERPRETER') == 'fixture':
        return fixture_interpret
    if interpreter.settings(env):
        return lambda request, context, history: interpreter.interpret(request, context, history, env=env)
    return None


def status(env=None):
    env = os.environ if env is None else env
    if env.get('ASSISTANT_INTERPRETER') == 'fixture':
        return {'enabled': True, 'mode': 'fixture'}
    return {**interpreter.status(env), 'mode': 'model'}


class Turn:
    def __init__(self, workspace_id, request, history, interpret, tool_options):
        self.id, self.workspace_id, self.request, self.history = str(uuid.uuid4()), str(workspace_id), request, list(history)
        self.interpret, self.tool_options = interpret, tool_options
        self.cond = threading.Condition()
        self.waiting = self.payload = self.answer = self.result = self.finished_at = None
        self.cancel_requested, self.activity, self.tools = False, 'Reading the map', None

    def public(self):
        with self.cond:
            out = {'turn_id': self.id, 'workspace_id': self.workspace_id, 'request': self.request,
                   'state': 'finished' if self.result else 'waiting' if self.waiting else 'working',
                   'waiting_for': self.waiting, 'activity': self.activity, 'cancel_requested': self.cancel_requested,
                   'job_id': self.tools.job_id if self.tools else None,
                   'job_kind': self.tools.job_kind if self.tools else None}
            if self.waiting:
                out[self.waiting] = self.payload
            if self.result:
                out['result'] = {k: self.result.get(k) for k in ('status', 'error', 'explanation', 'review')}
            return out

    def wait(self, kind, payload):
        with self.cond:
            if self.cancel_requested:
                return None
            self.waiting, self.payload, self.answer = kind, plain(payload), None  # what the browser sees is JSON
            self.activity = {'review': 'Waiting for your review', 'run_confirmation': 'Waiting for Run confirmation',
                             'display': 'Showing the result on the map', 'compare_view': 'Updating the Compare page'}[kind]
            self.cond.notify_all()
            answered = self.cond.wait_for(lambda: self.answer is not None or self.cancel_requested, WAIT_S[kind])
            answer, self.waiting, self.payload, self.answer = self.answer, None, None, None
            if not answered:
                self.cancel_requested = True  # an unanswered question ends the turn without acting
            return answer

    def respond(self, kind, body):
        with self.cond:
            if self.waiting != kind:
                raise HTTPException(status_code=409, detail=f'This turn is not waiting for {kind.replace("_", " ")}')
            self.answer = body
            self.cond.notify_all()

    def cancel(self):
        with self.cond:
            if not self.result:
                self.cancel_requested = True
                self.cond.notify_all()

    def run(self):
        def cancelled():
            return self.cancel_requested

        def interpret(request, context):
            try:
                return self.interpret(request, context, self.history)
            except interpreter.AssistantError as error:
                raise ContractError(error.code, str(error)) from None

        def confirm_run(args):
            answer = self.wait('run_confirmation', args)
            return bool(answer) and answer.get('approved') is True

        def display(run_id):
            answer = self.wait('display', {'run_id': run_id})
            return bool(answer) and answer.get('run_id') == run_id and answer.get('shown') is True

        def compare_view(args):
            return self.wait('compare_view', args)

        self.tools = ServerTools(self.workspace_id, self.id, confirm_run=confirm_run, display=display, cancelled=cancelled,
                                 compare_view=compare_view, **self.tool_options)

        def execute(op):
            if op['name'] not in ('confirm', 'show_run', 'compare_view'):
                self.activity = OPS.get(op['name'], op['name']).capitalize()
            return self.tools.execute(op)

        try:
            result = run_staged(self.request, interpret, execute, lambda review: self.wait('review', review), cancelled)
        except Exception:  # noqa: BLE001 - the controller explains its own failures; this is a last resort
            result = {'status': 'failed', 'error': {'code': 'internal_error', 'message': 'Controller failed'},
                      'explanation': {'status': 'failed', 'summary': 'The assistant stopped unexpectedly. Check the map before trying again.',
                                      'next_steps': ['Check the map and try again']}}
        with self.cond:
            self.result, self.finished_at, self.waiting = result, time.monotonic(), None
            self.cond.notify_all()


def _prune():
    now = time.monotonic()
    for key in [k for k, t in _turns.items() if t.finished_at and now - t.finished_at > KEEP_FINISHED_S]:
        del _turns[key]


def start(workspace_id, request, history=(), interpret=None, tool_options=None, background=True):
    interpret = interpret or interpreter_for()
    if not interpret:
        raise HTTPException(status_code=503, detail='The assistant is not configured on this server')
    try:
        interpreter._check(request, history)
    except interpreter.AssistantError as error:
        raise HTTPException(status_code=422, detail=str(error)) from None
    with _lock:
        _prune()
        if any(t.workspace_id == str(workspace_id) and not t.result for t in _turns.values()):
            raise HTTPException(status_code=409, detail='The assistant is still working on this map. Wait for it or cancel it first.')
        turn = Turn(workspace_id, request, history, interpret, tool_options or {})
        _turns[turn.id] = turn
    if background:
        threading.Thread(target=turn.run, name=f'turn-{turn.id[:8]}', daemon=True).start()
    else:
        turn.run()
    return turn.public()


def get(turn_id):
    turn = _turns.get(str(turn_id))
    if not turn:
        raise HTTPException(status_code=404, detail='Unknown or expired assistant turn')
    return turn


def respond(turn_id, kind, body):
    turn = get(turn_id)
    turn.respond(kind, body)
    return turn.public()


def cancel(turn_id):
    turn = get(turn_id)
    turn.cancel()
    return turn.public()
