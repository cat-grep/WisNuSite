"""Intent interpreter: one forced tool call through the LiteLLM gateway. It never executes anything.

The gateway request is built from intent_contract.json exactly as the evaluated Node
interpreter builds it (tests/fixtures/interpreter_bodies.json holds golden bodies), so
evaluation results carry over. Provider response bodies and headers are never propagated:
they can contain credentials or echoed prompts. No retries and no model fallback.
"""
import json
import os
import socket
import urllib.error
import urllib.request
from pathlib import Path

from . import usage

CONTRACT = json.loads(Path(__file__).with_name('intent_contract.json').read_text(encoding='utf-8'))


class AssistantError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def settings(env=None):
    """Gateway settings, or None when the assistant is not configured (manual features still work)."""
    env = os.environ if env is None else env
    if not env.get('LITELLM_MASTER_KEY') or not env.get('LITELLM_BASE_URL'):
        return None
    try:
        return {'url': env['LITELLM_BASE_URL'].rstrip('/'), 'key': env['LITELLM_MASTER_KEY'],
                'alias': env.get('ASSISTANT_MODEL_ALIAS', 'wisnusite-eval'), 'model': env.get('OPENAI_EVAL_MODEL', 'unknown'),
                'max_output': int(env.get('ASSISTANT_MAX_OUTPUT_TOKENS', '2048')), 'timeout': float(env.get('ASSISTANT_TIMEOUT_S', '60')),
                'reasoning': env.get('ASSISTANT_REASONING_EFFORT') or None,
                'daily_limit': int(env.get('ASSISTANT_DAILY_TOKEN_LIMIT', '200000'))}
    except ValueError:
        raise AssistantError('misconfigured', 'Assistant limits must be numbers') from None


def _js(value):
    """Match JSON.stringify: integral floats (pydantic weights) print as integers."""
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, dict):
        return {k: _js(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_js(v) for v in value]
    return value


def _variant(properties):
    return {'type': 'object', 'properties': properties, 'required': list(properties), 'additionalProperties': False}


def _check(request, history):
    if not isinstance(request, str) or not request.strip() or len(request) > 4000:
        raise AssistantError('invalid_request', 'Request must be 1-4000 characters')
    valid = isinstance(history, (list, tuple)) and len(history) <= 8 and len(history) % 2 == 0 and all(
        isinstance(m, dict) and set(m) == {'role', 'text'} and m['role'] == ('assistant' if i % 2 else 'user')
        and isinstance(m['text'], str) and m['text'].strip() and len(m['text']) <= 4000 for i, m in enumerate(history))
    if not valid:
        raise AssistantError('invalid_request', 'Invalid clarification history')


def build_body(cfg, request, context, history=()):
    _check(request, history)
    tool = CONTRACT['tool']
    body = {'model': cfg['alias'],
            'messages': [{'role': 'system', 'content': CONTRACT['system_prompt']},
                         *({'role': m['role'], 'content': m['text']} for m in history),
                         {'role': 'user', 'content': request},
                         {'role': 'system', 'content': CONTRACT['context_prefix'] + json.dumps(_js(context), separators=(',', ':'), ensure_ascii=False)}],
            'tools': [{'type': 'function', 'function': {'name': tool['name'], 'description': tool['description'], 'strict': tool['strict'],
                                                        'parameters': _variant({'args': {'anyOf': [CONTRACT['intent_schema'], CONTRACT['clarification_schema']]}})}}],
            'tool_choice': {'type': 'function', 'function': {'name': tool['name']}},
            'parallel_tool_calls': False,
            'max_completion_tokens': cfg['max_output']}
    if cfg['reasoning']:
        body['reasoning_effort'] = cfg['reasoning']
    return body


def _parse(data):
    """The single submit_intent call's args: either a clarification or an unvalidated intent."""
    choice = (data.get('choices') or [None])[0] if isinstance(data, dict) else None
    message = choice.get('message') if isinstance(choice, dict) else None
    if not message:
        raise AssistantError('invalid_response', 'The model returned no answer')
    if choice.get('finish_reason') in ('length', 'content_filter'):
        raise AssistantError('invalid_response', 'The model answer was incomplete or filtered')
    calls = message.get('tool_calls') or []
    if len(calls) != 1 or calls[0].get('function', {}).get('name') != CONTRACT['tool']['name']:
        raise AssistantError('invalid_response', 'The model did not return a structured request')
    try:
        envelope = json.loads(calls[0]['function']['arguments'])
    except (TypeError, ValueError):
        raise AssistantError('invalid_response', 'The model returned malformed arguments') from None
    # Models sometimes drop the {"args": ...} wrapper; the bare answer is the same answer.
    if isinstance(envelope, dict) and 'args' not in envelope and envelope and set(envelope) <= {'clarification', 'actions'}:
        envelope = {'args': envelope}
    if not isinstance(envelope, dict) or set(envelope) - {'target', 'args'} or not isinstance(envelope.get('args'), dict):
        raise AssistantError('invalid_response', 'The model returned an invalid tool envelope')
    args = envelope['args']
    if set(args) == {'clarification'} and isinstance(args['clarification'], str) and args['clarification'].strip():
        return args
    if not isinstance(args.get('actions'), list):
        raise AssistantError('invalid_response', 'The model returned neither actions nor a clarification')
    return args  # Semantic validation (contracts) happens in the controller's Understand stage.


def interpret(request, context, history=(), *, env=None, opener=urllib.request.urlopen):
    cfg = settings(env)
    if not cfg:
        raise AssistantError('disabled', 'The assistant is not configured on this server')
    body = build_body(cfg, request, context, history)
    try:
        request_id = usage.reserve(cfg['model'], body, cfg['max_output'], cfg['daily_limit'])
    except usage.LimitReached:
        raise AssistantError('daily_limit', 'The assistant reached its daily usage limit; try again after 00:00 UTC') from None
    http = urllib.request.Request(cfg['url'] + '/v1/chat/completions', data=json.dumps(body).encode('utf-8'), method='POST',
                                  headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cfg['key']})
    try:
        with opener(http, timeout=cfg['timeout']) as response:
            data = json.loads(response.read())
    except urllib.error.HTTPError as error:
        usage.unknown(request_id)
        raise AssistantError('gateway_error', f'The model gateway returned HTTP {error.code}; not retried') from None
    except (urllib.error.URLError, socket.timeout, TimeoutError, OSError) as error:
        usage.unknown(request_id)
        # A refused or unresolvable connection means the gateway is not running; a timeout means it is slow.
        if isinstance(getattr(error, 'reason', error), TimeoutError):
            raise AssistantError('gateway_timeout', f"The model gateway did not answer within {cfg['timeout']:g} s; not retried") from None
        raise AssistantError('gateway_unavailable', 'The model gateway is not reachable; not retried') from None
    except ValueError:
        usage.unknown(request_id)
        raise AssistantError('invalid_response', 'The model gateway returned invalid JSON') from None
    usage.settle(request_id, data.get('usage') if isinstance(data, dict) else None)
    return _parse(data)


def status(env=None):
    cfg = settings(env)
    if not cfg:
        return {'enabled': False}
    return {'enabled': True, 'model': cfg['model'], 'daily_token_limit': cfg['daily_limit'], 'used_today': usage.used_today()}
