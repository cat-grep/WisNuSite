-- Deleting a scenario that produced runs only marks it deleted: its runs and rasters stay reproducible.
ALTER TABLE app.scenarios ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
