-- Some supplied source rasters store only presence (1) and leave absence as NoData.
-- They are not 0/1 masks: using them in overlay would mark every other cell as missing
-- data. Classify them separately so the features are rasterized explicitly instead.
ALTER TABLE app.layers DROP CONSTRAINT layers_raster_semantics_check;
ALTER TABLE app.layers ADD CONSTRAINT layers_raster_semantics_check
    CHECK (raster_semantics IN ('mask', 'values', 'presence'));

UPDATE app.layers SET raster_semantics = 'presence'
WHERE kind = 'dataset' AND raster_semantics = 'mask'
  AND (stats->>'valid')::bigint > 0 AND stats->>'ones' = stats->>'valid';
