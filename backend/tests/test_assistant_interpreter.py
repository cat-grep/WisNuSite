"""Assistant interpreter contracts with a fake gateway and fake usage ledger; no provider calls."""
import io
import json
import socket
import urllib.error
from contextlib import contextmanager
from pathlib import Path

import pytest
from app.assistant import interpreter, usage

GOLDEN = json.loads((Path(__file__).parent / 'fixtures' / 'interpreter_bodies.json').read_text(encoding='utf-8'))
ENV = {'LITELLM_BASE_URL': 'http://gateway:4000', 'LITELLM_MASTER_KEY': 'test-only', 'OPENAI_EVAL_MODEL': 'openai/test-model',
       'ASSISTANT_REASONING_EFFORT': 'low', 'ASSISTANT_DAILY_TOKEN_LIMIT': '100000'}


def answer(args=None, **extra):
    message = {'tool_calls': [{'function': {'name': 'submit_intent', 'arguments': json.dumps({'args': args})}}]}
    return {'choices': [{'message': message, **extra}], 'usage': {'prompt_tokens': 1200, 'completion_tokens': 40}}


class Ledger:
    def __init__(self, limit_reached=False):
        self.limit_reached, self.events = limit_reached, []

    def reserve(self, model, body, max_output, limit):
        if self.limit_reached:
            raise usage.LimitReached()
        self.events.append(('reserve', model, limit))
        return 'request-1'

    def settle(self, request_id, data):
        self.events.append(('settle', data))

    def unknown(self, request_id):
        self.events.append(('unknown',))


@pytest.fixture
def ledger(monkeypatch):
    fake = Ledger()
    for name in ('reserve', 'settle', 'unknown'):
        monkeypatch.setattr(usage, name, getattr(fake, name))
    return fake


def gateway(payload=None, error=None, sent=None):
    def opener(request, timeout):
        if sent is not None:
            sent.append((request, timeout))
        if error:
            raise error
        return io.BytesIO(json.dumps(payload).encode())
    return opener


@pytest.mark.parametrize('case', GOLDEN['cases'], ids=lambda c: c['input']['request'])
def test_request_body_matches_evaluated_node_interpreter(case):
    s = GOLDEN['settings']
    cfg = {'alias': s['alias'], 'max_output': s['max_output'], 'reasoning': s['reasoning']}
    i = case['input']
    assert interpreter.build_body(cfg, i['request'], i['context'], i['history']) == case['body']


def test_context_numbers_print_like_javascript():
    cfg = {'alias': 'a', 'max_output': 10, 'reasoning': None}
    content = interpreter.build_body(cfg, 'Hi', {'weight': 1.0, 'opacity': 37.5})['messages'][-1]['content']
    assert content.endswith('{"weight":1,"opacity":37.5}')


def test_disabled_without_gateway_settings_makes_no_request(ledger):
    with pytest.raises(interpreter.AssistantError) as error:
        interpreter.interpret('Hide Slope', {}, env={}, opener=gateway(error=AssertionError('no network')))
    assert error.value.code == 'disabled' and ledger.events == []


def test_daily_limit_stops_before_network(monkeypatch):
    monkeypatch.setattr(usage, 'reserve', Ledger(limit_reached=True).reserve)
    with pytest.raises(interpreter.AssistantError) as error:
        interpreter.interpret('Hide Slope', {}, env=ENV, opener=gateway(error=AssertionError('no network')))
    assert error.value.code == 'daily_limit'


def test_successful_call_sends_auth_and_settles_usage(ledger):
    sent = []
    result = interpreter.interpret('Hide Slope', {'workspace': {}}, env=ENV,
                                   opener=gateway(answer({'actions': [{'kind': 'run', 'show_result': True}]}), sent=sent))
    assert result == {'actions': [{'kind': 'run', 'show_result': True}]}
    request, timeout = sent[0]
    assert request.full_url == 'http://gateway:4000/v1/chat/completions' and request.get_header('Authorization') == 'Bearer test-only'
    assert timeout == 60 and json.loads(request.data)['tool_choice']['function']['name'] == 'submit_intent'
    assert ledger.events == [('reserve', 'openai/test-model', 100000), ('settle', {'prompt_tokens': 1200, 'completion_tokens': 40})]


def test_clarification_is_returned_as_is(ledger):
    result = interpreter.interpret('Adjust it', {}, env=ENV, opener=gateway(answer({'clarification': 'Which layer?'})))
    assert result == {'clarification': 'Which layer?'}


@pytest.mark.parametrize('bare', [{'clarification': 'Which cooling water layer?'}, {'actions': [{'kind': 'run'}]}])
def test_an_answer_without_the_args_wrapper_is_the_same_answer(ledger, bare):
    """Seen live on 2026-11-29: the model sent {"clarification": ...} instead of {"args": {"clarification": ...}}."""
    message = {'tool_calls': [{'function': {'name': 'submit_intent', 'arguments': json.dumps(bare)}}]}
    payload = {'choices': [{'message': message}], 'usage': {'prompt_tokens': 1, 'completion_tokens': 1}}
    assert interpreter.interpret('Add cooling water', {}, env=ENV, opener=gateway(payload)) == bare


@pytest.mark.parametrize('error,code', [
    (socket.timeout('timed out'), 'gateway_timeout'),
    (urllib.error.URLError(socket.timeout('timed out')), 'gateway_timeout'),
    (urllib.error.URLError(ConnectionRefusedError(111, 'refused')), 'gateway_unavailable'),
    (urllib.error.URLError('refused'), 'gateway_unavailable'),
    (urllib.error.HTTPError('u', 401, 'secret provider body', {}, io.BytesIO(b'sk-leak')), 'gateway_error'),
])
def test_transport_failures_mark_usage_unknown_and_hide_provider_details(ledger, error, code):
    with pytest.raises(interpreter.AssistantError) as raised:
        interpreter.interpret('Hide Slope', {}, env=ENV, opener=gateway(error=error))
    assert raised.value.code == code and ledger.events[-1] == ('unknown',)
    assert 'secret' not in str(raised.value) and 'sk-' not in str(raised.value)


@pytest.mark.parametrize('payload', [
    {'choices': []},
    answer({'actions': []}, finish_reason='length'),
    {'choices': [{'message': {'tool_calls': [{'function': {'name': 'submit_intent', 'arguments': '{bad'}}]}}]},
    {'choices': [{'message': {'tool_calls': [{'function': {'name': 'other', 'arguments': '{}'}}]}}]},
    answer({'neither': True}),
    answer({'clarification': '   '}),
])
def test_malformed_answers_are_rejected(ledger, payload):
    with pytest.raises(interpreter.AssistantError) as error:
        interpreter.interpret('Hide Slope', {}, env=ENV, opener=gateway(payload))
    assert error.value.code == 'invalid_response'


@pytest.mark.parametrize('request_text,history', [('', []), ('x' * 4001, []), ('ok', [{'role': 'assistant', 'text': 'hi'}])])
def test_invalid_requests_never_reach_the_ledger(ledger, request_text, history):
    with pytest.raises(interpreter.AssistantError) as error:
        interpreter.interpret(request_text, {}, history, env=ENV, opener=gateway(error=AssertionError('no network')))
    assert error.value.code == 'invalid_request' and ledger.events == []


def test_reservation_respects_daily_cap(monkeypatch):
    used = {'value': 0}

    class Connection:
        def transaction(self):
            @contextmanager
            def block():
                yield
            return block()

        def execute(self, statement, params=()):
            self.statement = statement
            return self

        def fetchone(self):
            return {'used': used['value']}

    @contextmanager
    def database(**kwargs):
        yield Connection()

    monkeypatch.setattr(usage, 'database', database)
    body = {'messages': ['x' * 100]}
    assert usage.reserve('m', body, 2048, 10_000)
    used['value'] = 10_000 - 4096 - 2048 - 10
    with pytest.raises(usage.LimitReached):
        usage.reserve('m', body, 2048, 10_000)
