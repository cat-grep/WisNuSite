-- Server-side working copy of one browser tab's scenario, so server tools (and the assistant)
-- see unsaved edits. Every write names the revision it was based on; stale writes are rejected.
CREATE TABLE app.workspaces (
    workspace_id uuid PRIMARY KEY,
    scenario_id  uuid REFERENCES app.scenarios(scenario_id) ON DELETE SET NULL,
    base_version integer CHECK (base_version >= 1),
    name         text NOT NULL,
    spec         jsonb NOT NULL,
    revision     integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX workspaces_updated_at ON app.workspaces (updated_at);
