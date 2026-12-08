-- Assistant model requests: reserved before the call, settled from provider usage afterwards.
-- Pending and unknown rows count at their reservation, so the daily cap errs on the safe side.
CREATE TABLE app.assistant_usage (
    request_id    uuid PRIMARY KEY,
    day           date NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    model         text NOT NULL,
    reserved      integer NOT NULL CHECK (reserved > 0),
    input_tokens  integer CHECK (input_tokens >= 0),
    output_tokens integer CHECK (output_tokens >= 0),
    status        text NOT NULL CHECK (status IN ('pending', 'settled', 'unknown'))
);
CREATE INDEX assistant_usage_day ON app.assistant_usage (day);
