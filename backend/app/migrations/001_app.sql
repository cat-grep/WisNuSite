-- Application state: layer catalog, scenarios, jobs and runs.
-- Imported source tables in `imports` stay untouched; derived rasters/vectors and
-- run results get their own schemas and are never overwritten.
CREATE SCHEMA IF NOT EXISTS app;
CREATE SCHEMA IF NOT EXISTS derived;
CREATE SCHEMA IF NOT EXISTS results;

CREATE TABLE app.layers (
    layer_id         text PRIMARY KEY,
    kind             text NOT NULL CHECK (kind IN ('dataset', 'derived')),
    name             text NOT NULL,
    publisher        text,
    source_url       text,
    version_id       text,
    vector_table     text,
    raster_table     text,
    geometry_type    text CHECK (geometry_type IN ('point', 'line', 'polygon')),
    feature_count    integer,
    -- mask: 0/1 with NoData, ready for overlay; values: needs Threshold first.
    raster_semantics text CHECK (raster_semantics IN ('mask', 'values')),
    unit             text,
    stats            jsonb,
    lineage          jsonb NOT NULL DEFAULT '[]',
    source_layer_id  text REFERENCES app.layers,
    created_at       timestamptz NOT NULL DEFAULT now(),
    CHECK (vector_table IS NOT NULL OR raster_table IS NOT NULL),
    CHECK (raster_table IS NULL OR raster_semantics IS NOT NULL)
);

CREATE TABLE app.scenarios (
    scenario_id     uuid PRIMARY KEY,
    name            text NOT NULL,
    current_version integer NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Versions are immutable; a save always inserts the next version.
CREATE TABLE app.scenario_versions (
    scenario_id uuid NOT NULL REFERENCES app.scenarios ON DELETE CASCADE,
    version     integer NOT NULL,
    name        text NOT NULL,
    spec        jsonb NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (scenario_id, version)
);

CREATE TABLE app.jobs (
    job_id           uuid PRIMARY KEY,
    kind             text NOT NULL CHECK (kind IN ('prepare', 'overlay')),
    status           text NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
    request          jsonb NOT NULL,
    idempotency_key  text UNIQUE,
    progress         real NOT NULL DEFAULT 0,
    message          text,
    error            text,
    output           jsonb,
    cancel_requested boolean NOT NULL DEFAULT false,
    created_at       timestamptz NOT NULL DEFAULT now(),
    started_at       timestamptz,
    finished_at      timestamptz
);

CREATE SEQUENCE app.run_number;

-- Only completed overlay jobs become runs; cancelled or failed jobs are not results.
CREATE TABLE app.runs (
    run_id            uuid PRIMARY KEY REFERENCES app.jobs,
    run_number        integer NOT NULL UNIQUE DEFAULT nextval('app.run_number'),
    scenario_id       uuid NOT NULL,
    scenario_version  integer NOT NULL,
    name              text NOT NULL,
    spec              jsonb NOT NULL,
    inputs            jsonb NOT NULL,
    result_table      text NOT NULL,
    summary           jsonb NOT NULL,
    algorithm_version text NOT NULL,
    created_at        timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (scenario_id, scenario_version) REFERENCES app.scenario_versions
);
