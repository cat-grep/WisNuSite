"""Daily token cap for assistant model requests, enforced before any network call.

A request reserves a conservative bound (UTF-8 request bytes + framing margin + maximum
output; not an exact tokenizer) and settles to the provider's reported usage. Pending
and unknown requests keep counting at their reservation. The day is the UTC date, which
matches the provider's free-token reset.
"""
import json
import uuid

from fastapi import HTTPException

from ..db import database

FRAMING_MARGIN = 4096


class LimitReached(Exception):
    pass


def _charge_today(connection):
    row = connection.execute("""
        SELECT coalesce(sum(CASE WHEN status = 'settled' THEN input_tokens + output_tokens ELSE reserved END), 0) AS used
        FROM app.assistant_usage WHERE day = (now() AT TIME ZONE 'UTC')::date""").fetchone()
    return int(row['used'])


def used_today():
    with database() as connection:
        return _charge_today(connection)


def reserve(model, body, max_output, limit):
    reserved = len(json.dumps(body, separators=(',', ':'), ensure_ascii=False).encode('utf-8')) + FRAMING_MARGIN + max_output
    request_id = uuid.uuid4()
    with database(read_only=False) as connection, connection.transaction():
        # Serialize reservations so two concurrent requests cannot both fit under the cap.
        connection.execute('SELECT pg_advisory_xact_lock(3071, 2)')
        if _charge_today(connection) + reserved > limit:
            raise LimitReached()
        connection.execute("INSERT INTO app.assistant_usage (request_id, day, model, reserved, status) "
                           "VALUES (%s, (now() AT TIME ZONE 'UTC')::date, %s, %s, 'pending')", (request_id, model, reserved))
    return request_id


def settle(request_id, usage):
    tokens = (usage or {}).get('prompt_tokens'), (usage or {}).get('completion_tokens')
    known = all(isinstance(t, int) and not isinstance(t, bool) and t >= 0 for t in tokens)
    try:
        with database(read_only=False) as connection:
            if known:
                connection.execute("UPDATE app.assistant_usage SET status = 'settled', input_tokens = %s, output_tokens = %s "
                                   "WHERE request_id = %s", (*tokens, request_id))
            else:
                connection.execute("UPDATE app.assistant_usage SET status = 'unknown' WHERE request_id = %s", (request_id,))
    except HTTPException:
        pass  # The reservation stays pending and keeps counting; never fail a completed answer on bookkeeping.
    return known


def unknown(request_id):
    settle(request_id, None)
