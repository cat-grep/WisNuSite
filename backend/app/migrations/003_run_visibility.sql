-- List visibility only: retain reproducible runs and their result rasters.
ALTER TABLE app.runs ADD COLUMN IF NOT EXISTS hidden boolean NOT NULL DEFAULT false;
