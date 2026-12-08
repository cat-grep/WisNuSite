"""stdio bridge so the Node evaluation harness drives this controller (evaluation always tests production code).

One JSON object per line. The first line from the host chooses the operation:
  {"op": "run", "request": ..., "has_review": bool, "max_calls"?: n, "max_polls"?: n, "aborted": bool}
      The controller then sends {"call": "interpret" | "execute" | "review_plan", "arg": ...} and the
      host answers {"value": ..., "aborted": bool} or {"error": "message", "aborted": bool}.
      "aborted" carries the host's cancel signal. The last line is {"done": result}.
  {"op": "validate_intent", "intent": ...}
  {"op": "ground", "intent": ..., "context": ..., "catalog": [...], "boundaries": {...}}
      Answered with {"done": value} or {"contract_error": {"code", "message", "details"}}.
Run with the backend directory as working directory: python -m app.assistant.bridge
"""
import json
import sys

from .contracts import ContractError, ground, validate_intent
from .controller import run_staged
from .values import UNDEF, dumps


class HostError(Exception):
    """A host callback failed; the controller reports it as an internal error."""


def serve(read_line, write_line):
    first = json.loads(read_line())
    state = {'aborted': bool(first.get('aborted'))}

    def call(name, arg):
        write_line(dumps({'call': name, 'arg': arg}))
        reply = json.loads(read_line())
        state['aborted'] = state['aborted'] or bool(reply.get('aborted'))
        if 'error' in reply:
            raise HostError(reply['error'])
        return reply.get('value', UNDEF)

    op = first.get('op')
    if op == 'run':
        limits = {k: first[k] for k in ('max_calls', 'max_polls') if isinstance(first.get(k), int)}
        result = run_staged(first.get('request', UNDEF), lambda request, context: call('interpret', {'request': request, 'context': context}),
                            lambda operation: call('execute', operation),
                            (lambda review: call('review_plan', review)) if first.get('has_review') else None,
                            lambda: state['aborted'], **limits)
        write_line(dumps({'done': result}))
        return
    try:
        if op == 'validate_intent':
            value = validate_intent(first.get('intent', UNDEF))
        elif op == 'ground':
            value = ground(first['intent'], first['context'], first.get('catalog', []), first.get('boundaries', {}), request=first.get('request'))
        else:
            raise ValueError('Unknown bridge operation')
    except ContractError as e:
        write_line(dumps({'contract_error': {'code': e.code, 'message': e.message, 'details': e.details}}))
        return
    write_line(dumps({'done': value}))


def main():
    stdin = open(sys.stdin.fileno(), encoding='utf-8', closefd=False)
    stdout = open(sys.stdout.fileno(), 'w', encoding='utf-8', newline='\n', closefd=False)

    def read_line():
        line = stdin.readline()
        if not line:
            raise SystemExit('Host closed the bridge')
        return line

    def write_line(text):
        stdout.write(text + '\n')
        stdout.flush()

    serve(read_line, write_line)


if __name__ == '__main__':
    main()
