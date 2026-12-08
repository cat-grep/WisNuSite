"""JavaScript value semantics the controller was evaluated with, so the port stays observably identical.

UNDEF models a missing property (`undefined`): it is distinct from JSON null, falsy, prints as
"undefined" and is dropped from objects on serialization, as JSON.stringify drops it.
"""
import json
import math


class _Undefined:
    __slots__ = ()

    def __bool__(self):
        return False

    def __repr__(self):
        return 'UNDEF'

    def __copy__(self):
        return self

    def __deepcopy__(self, memo):
        return self


UNDEF = _Undefined()


def at(value, *path):
    """Optional chaining: value?.a?.b, with UNDEF for any missing step."""
    for key in path:
        if isinstance(value, dict):
            value = value.get(key, UNDEF)
        elif isinstance(value, list) and isinstance(key, int) and 0 <= key < len(value):
            value = value[key]
        else:
            return UNDEF
    return value


def number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def equal(a, b):
    """util.isDeepStrictEqual for JSON values: booleans never equal numbers, key order ignored."""
    if isinstance(a, bool) or isinstance(b, bool):
        return type(a) is type(b) and a == b
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(equal(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(equal(x, y) for x, y in zip(a, b))
    if isinstance(a, (dict, list)) or isinstance(b, (dict, list)):
        return False
    if number(a) and number(b):
        return a == b
    return type(a) is type(b) and a == b


def text(value):
    """String(value) / template-literal formatting."""
    if value is UNDEF:
        return 'undefined'
    if value is None:
        return 'null'
    if isinstance(value, bool):
        return 'true' if value else 'false'
    if isinstance(value, float):
        if math.isfinite(value) and value.is_integer():
            return str(int(value))
        return repr(value)
    if isinstance(value, (dict, list)):
        return '[object Object]' if isinstance(value, dict) else ','.join('' if v is None or v is UNDEF else text(v) for v in value)
    return str(value)


def plain(value):
    """What JSON.stringify keeps: UNDEF dropped from objects (null in arrays), integral floats as integers."""
    if isinstance(value, dict):
        return {k: plain(v) for k, v in value.items() if v is not UNDEF}
    if isinstance(value, (list, tuple)):
        return [None if v is UNDEF else plain(v) for v in value]
    if isinstance(value, float) and math.isfinite(value) and value.is_integer():
        return int(value)
    return value


def dumps(value):
    return json.dumps(plain(value), separators=(',', ':'), ensure_ascii=False)


def _sort(value):
    if isinstance(value, dict):
        return {k: _sort(value[k]) for k in sorted(value)}
    if isinstance(value, (list, tuple)):
        return [_sort(v) for v in value]
    return value


def stable(value):
    """The simulator's stable(): JSON with recursively sorted keys (review digests depend on it)."""
    return dumps(_sort(plain(value)))


def join_list(items):
    items = list(items)
    return ''.join(items) if len(items) < 2 else ', '.join(items[:-1]) + ' and ' + items[-1]
