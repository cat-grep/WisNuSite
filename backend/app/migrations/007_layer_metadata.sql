-- Curated documentation for imported datasets, loaded from config/catalog/layer_metadata.csv.
-- The file is the source of truth: each load replaces these rows. Keyed by dataset ID without a
-- foreign key, so a row survives a re-import and can be written before its dataset is imported.
CREATE TABLE app.layer_metadata (
    layer_id       text PRIMARY KEY,
    publisher      text,
    source_product text,
    source_url     text,
    data_year      text,
    description    text,
    preprocessing  text,
    limitations    text,
    reference      text,
    loaded_at      timestamptz NOT NULL DEFAULT now()
);

-- User notes on a catalog layer, shared by every scenario that uses it. Kept apart from
-- app.layers so a note survives the re-import of a dataset under the same ID.
CREATE TABLE app.layer_notes (
    layer_id   text PRIMARY KEY,
    note       text NOT NULL CHECK (length(note) BETWEEN 1 AND 4000),
    updated_at timestamptz NOT NULL DEFAULT now()
);
