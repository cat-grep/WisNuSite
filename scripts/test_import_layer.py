"""Small synthetic checks: reprojection, repair, resampling, and fail-closed metadata."""
import tempfile
import os
import uuid
import unittest
from pathlib import Path
from unittest.mock import patch

from osgeo import gdal, ogr, osr
import import_layer as pipeline


class PreparationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir="/work")
        self.root = Path(self.temp.name)
        srs = osr.SpatialReference()
        srs.ImportFromEPSG(4326)
        ds = ogr.GetDriverByName("GPKG").CreateDataSource(str(self.root / "input.gpkg"))
        layer = ds.CreateLayer("features", srs, ogr.wkbPolygon)
        feature = ogr.Feature(layer.GetLayerDefn())
        # Self-intersecting bow-tie polygon, requiring repair.
        feature.SetGeometry(ogr.CreateGeometryFromWkt(
            "POLYGON((-90 44,-89.99 44.01,-90 44.01,-89.99 44,-90 44))"))
        layer.CreateFeature(feature)
        feature = layer = ds = None
        raster = gdal.GetDriverByName("GTiff").Create(str(self.root / "input.tif"), 10, 10, 1, gdal.GDT_Byte)
        raster.SetProjection(srs.ExportToWkt())
        raster.SetGeoTransform((-90, 0.001, 0, 44.01, 0, -0.001))
        raster.GetRasterBand(1).SetNoDataValue(0)
        raster.GetRasterBand(1).Fill(7)
        raster = None
        self.config = dict(dataset_id="test", vector="input.gpkg", raster="input.tif",
                           target_srid=3071, resolution=100, resampling="near", expected_source_nodata=0)
        original = pipeline.source_path
        self.redirect = patch.object(pipeline, "source_path", lambda root, name: original(self.root, name))
        self.redirect.start()

    def tearDown(self):
        self.redirect.stop()
        self.temp.cleanup()

    def run_prepare(self):
        output = self.root / "out"
        output.mkdir()
        report = {}
        result = pipeline.prepare(self.config, output, report)
        return result, report

    def test_reprojection_repair_and_categories(self):
        (_, raster), report = self.run_prepare()
        self.assertEqual(report["source"]["vector"]["invalid"], 1)
        self.assertEqual(report["prepared"]["vector"]["invalid"], 0)
        self.assertEqual(report["prepared"]["vector"]["count"], 1)
        ds = gdal.Open(str(raster))
        values = set(ds.GetRasterBand(1).ReadRaster())
        self.assertTrue(values <= {0, 7})
        self.assertIn(7, values)

    def test_unexpected_nodata_rejected(self):
        self.config["expected_source_nodata"] = 255
        with self.assertRaisesRegex(ValueError, "NoData differs"):
            self.run_prepare()

    def test_reference_preserves_fractional_origin_and_extent(self):
        reference = gdal.GetDriverByName("GTiff").Create(str(self.root / "reference.tif"), 30, 40, 1, gdal.GDT_Byte)
        srs = osr.SpatialReference()
        srs.ImportFromEPSG(3071)
        reference.SetProjection(srs.ExportToWkt())
        transform = (519005.835506834, 100, 0, 426700.919598249, 0, -100)
        reference.SetGeoTransform(transform)
        reference.GetRasterBand(1).SetNoDataValue(255)
        reference = None
        self.config["reference_raster"] = "reference.tif"
        _, report = self.run_prepare()
        actual = report["prepared"]["raster"]
        self.assertEqual((actual["width"], actual["height"]), (30, 40))
        for a, b in zip(actual["transform"], transform):
            self.assertAlmostEqual(a, b, places=7)
        self.assertEqual(actual["nodata"], 0)
        self.assertFalse(report["reference_grid"]["mask_applied"])

    def test_missing_crs_rejected(self):
        raster = gdal.Open(str(self.root / "input.tif"), gdal.GA_Update)
        raster.SetProjection("")
        raster = None
        with self.assertRaisesRegex(ValueError, "CRS missing"):
            self.run_prepare()

    def test_explicit_local_crs_override(self):
        self.config.pop("vector")
        ds = gdal.Open(str(self.root / "input.tif"), gdal.GA_Update)
        ds.SetProjection('LOCAL_CS["unresolved",UNIT["metre",1]]')
        ds.SetGeoTransform((520000, 100, 0, 400000, 0, -100))
        ds = None
        self.config["raster_source_crs"] = "EPSG:3071"
        _, report = self.run_prepare()
        self.assertEqual(report["source_crs_override"]["raster"], "EPSG:3071")

    def test_empty_source_skip(self):
        ds = ogr.Open(str(self.root / "input.gpkg"), update=1)
        layer = ds.GetLayer(0)
        ids = [feature.GetFID() for feature in layer]
        for fid in ids:
            layer.DeleteFeature(fid)
        layer = ds = None
        self.config["empty_vector"] = "skip"
        with self.assertRaises(pipeline.EmptyLayer):
            self.run_prepare()

    def test_collapsed_polygon_quarantine(self):
        ds = ogr.GetDriverByName("GPKG").CreateDataSource(str(self.root / "collapsed.gpkg"))
        srs = osr.SpatialReference()
        srs.ImportFromEPSG(3071)
        layer = ds.CreateLayer("features", srs, ogr.wkbPolygon)
        for wkt in ("POLYGON((520000 400000,520100 400000,520100 400100,520000 400000))",
                    "POLYGON((520000 400000,520050 400000,520100 400000,520000 400000))"):
            feature = ogr.Feature(layer.GetLayerDefn())
            feature.SetGeometry(ogr.CreateGeometryFromWkt(wkt))
            layer.CreateFeature(feature)
        feature = layer = ds = None
        self.config["vector"] = "collapsed.gpkg"
        self.config["quarantine_collapsed_polygons"] = True
        _, report = self.run_prepare()
        self.assertEqual(report["quarantine"]["count"], 1)
        self.assertEqual(report["prepared"]["vector"]["count"], 1)
        self.assertTrue((self.root / "out/quarantine.gpkg").exists())

    def use_vector_only(self):
        ref = gdal.Warp(str(self.root / "reference.tif"), str(self.root / "input.tif"),
                        dstSRS="EPSG:3071", xRes=100, yRes=100, targetAlignedPixels=True)
        ref = None
        self.config.pop("raster")
        self.config.pop("resampling")
        self.config.pop("expected_source_nodata")
        self.config["reference_raster"] = "reference.tif"

    def test_vector_only_binary_presence(self):
        self.use_vector_only()
        (_, raster), report = self.run_prepare()
        ds = gdal.Open(str(raster))
        self.assertEqual(set(ds.GetRasterBand(1).ReadRaster()), {0, 1})
        self.assertEqual(ds.GetRasterBand(1).GetNoDataValue(), 255)
        self.assertEqual(report["prepared"]["vector"]["invalid"], 0)

    def test_vector_only_requires_grid(self):
        self.config.pop("raster")
        with self.assertRaisesRegex(ValueError, "requires a reference"):
            self.run_prepare()

    def test_raster_only(self):
        self.config.pop("vector")
        (vector, raster), report = self.run_prepare()
        self.assertIsNone(vector)
        self.assertNotIn("vector", report["prepared"])
        self.assertTrue(raster.is_file())

    def test_missing_nodata_preserves_valid_zero(self):
        self.config.pop("vector")
        ds = gdal.Open(str(self.root / "input.tif"), gdal.GA_Update)
        ds.GetRasterBand(1).DeleteNoDataValue()
        ds.GetRasterBand(1).Fill(0)
        ds = None
        self.config.update(expected_source_nodata=None, nodata_when_missing="nan")
        (_, raster), report = self.run_prepare()
        self.assertEqual(report["prepared"]["raster"]["nodata"], "NaN")
        self.assertEqual(report["prepared"]["raster"]["pixel_type"], "Float64")
        ds = gdal.Open(str(raster))
        self.assertEqual(ds.GetRasterBand(1).ComputeRasterMinMax(), (0.0, 0.0))

    def test_point_and_line_presence(self):
        self.use_vector_only()
        grid = gdal.Open(str(self.root / "reference.tif"))
        x, _, _, y, _, _ = grid.GetGeoTransform()
        grid = None
        for name, geometry_type, wkt in (
            ("point", ogr.wkbPoint, f"POINT({x+50} {y-50})"),
            ("line", ogr.wkbLineString, f"LINESTRING({x+50} {y-50},{x+250} {y-50})")):
            ds = ogr.GetDriverByName("GPKG").CreateDataSource(str(self.root / (name+".gpkg")))
            srs = osr.SpatialReference()
            srs.ImportFromEPSG(3071)
            layer = ds.CreateLayer("features", srs, geometry_type)
            feature = ogr.Feature(layer.GetLayerDefn())
            feature.SetGeometry(ogr.CreateGeometryFromWkt(wkt))
            layer.CreateFeature(feature)
            feature = layer = ds = None
            self.config["vector"] = name+".gpkg"
            out = self.root / name
            out.mkdir()
            _, raster = pipeline.prepare(self.config, out, {})
            ds = gdal.Open(str(raster))
            self.assertEqual(ds.GetRasterBand(1).ReadRaster(0, 0, 1, 1), b"\x01")
            ds = None

    @unittest.skipUnless(os.environ.get("RUN_IMPORT_DB_TESTS") == "1", "Database integration opt-in")
    def test_database_single_input_modes(self):
        original_config = self.config.copy()
        for mode in ("raster", "vector"):
            self.config = original_config.copy()
            if mode == "raster":
                self.config.pop("vector")
            else:
                self.use_vector_only()
            out = self.root / mode
            out.mkdir()
            report = {}
            vector, raster = pipeline.prepare(self.config, out, report)
            run_id = uuid.uuid4().hex[:12]
            try:
                pipeline.load(self.config, vector, raster, run_id, report)
                self.assertEqual(report["database"]["vector_table"] is None, mode == "raster")
                pg = ogr.Open("PG:", update=1)
                table = report["database"]["raster_table"]
                result = pg.ExecuteSQL(f"SELECT ST_BandNoDataValue(rast, 1) AS nodata FROM {table} LIMIT 1")
                self.assertEqual(result.GetNextFeature().GetField("nodata"), 0 if mode == "raster" else 255)
                pg.ReleaseResultSet(result)
            finally:
                pg = ogr.Open("PG:", update=1)
                for suffix in ("vector", "raster"):
                    pg.ExecuteSQL(f'DROP TABLE IF EXISTS imports."test_{run_id}_{suffix}"')


if __name__ == "__main__":
    unittest.main()
