import csv
import tempfile
import unittest
from pathlib import Path
import import_all as batch


class BatchTests(unittest.TestCase):
    def test_windows_paths_and_duplicates(self):
        with tempfile.TemporaryDirectory(dir="/work") as directory:
            root = Path(directory)
            (root / "layer.tif").touch()
            self.assertEqual(batch.resolve(root, batch.index_files(root), r"W:\old\layer.tif"), "layer.tif")
            (root / "nested").mkdir()
            (root / "nested/layer.tif").touch()
            with self.assertRaisesRegex(ValueError, "found 2"):
                batch.resolve(root, batch.index_files(root), "layer.tif")

    def test_missing_file_is_not_absent_input(self):
        with tempfile.TemporaryDirectory(dir="/work") as directory:
            root = Path(directory)
            with self.assertRaisesRegex(ValueError, "found 0"):
                batch.layer_config({}, {"Dataset Name": "X", "Vector File Path": "lost.geojson",
                                       "Raster File Path": ""}, root, {})

    def test_csv_quotes_bom_and_unique_names(self):
        with tempfile.TemporaryDirectory(dir="/work") as directory:
            path = Path(directory) / "catalog.csv"
            with path.open("w", encoding="utf-8-sig", newline="") as stream:
                writer = csv.writer(stream)
                writer.writerow(["Dataset Name", "Vector File Path", "Raster File Path"])
                writer.writerow(["Parks, forests", "a.geojson", ""])
            self.assertEqual(batch.read_rows(path)[0]["Dataset Name"], "Parks, forests")
            with path.open("a", encoding="utf-8", newline="") as stream:
                csv.writer(stream).writerow(["Parks, forests", "b.geojson", ""])
            with self.assertRaisesRegex(ValueError, "unique"):
                batch.read_rows(path)

    def test_stable_sql_safe_ids(self):
        self.assertEqual(batch.dataset_id("Hospitals"), batch.dataset_id("Hospitals"))
        self.assertNotEqual(batch.dataset_id("Parks A"), batch.dataset_id("Parks-A"))
        self.assertRegex(batch.dataset_id("1; DROP TABLE / 測試"), r"^[a-z][a-z0-9_]{0,23}$")

    def test_pinned_dataset_id_survives_a_rename(self):
        with tempfile.TemporaryDirectory(dir="/work") as directory:
            root = Path(directory)
            (root / "a.geojson").write_text("{}")
            index = batch.index_files(root)
            row = {"Dataset Name": "Old name", "Vector File Path": "a.geojson", "Raster File Path": ""}
            before = batch.layer_config({}, row, root, index)
            empty = batch.layer_config({}, {**row, "Dataset ID": ""}, root, index)
            self.assertEqual(before, empty, "an empty Dataset ID cell changes nothing, so no fingerprint moves")
            renamed = batch.layer_config({}, {**row, "Dataset Name": "New name", "Dataset ID": before["dataset_id"]}, root, index)
            self.assertEqual(renamed["dataset_id"], before["dataset_id"])
            self.assertEqual(renamed["catalog"]["Dataset Name"], "New name")
            with self.assertRaisesRegex(ValueError, "Invalid Dataset ID"):
                batch.layer_config({}, {**row, "Dataset ID": "x; DROP"}, root, index)

    def test_fingerprint_tracks_data_and_effective_policy(self):
        with tempfile.TemporaryDirectory(dir="/work") as directory:
            root = Path(directory)
            (root / "a.tif").write_bytes(b"source one")
            config = {"dataset_id": "test", "raster": "a.tif"}
            original = batch.fingerprint(config, root)
            self.assertEqual(original, batch.fingerprint(config.copy(), root))
            config["raster_source_crs"] = "EPSG:3071"
            self.assertNotEqual(original, batch.fingerprint(config, root))
            del config["raster_source_crs"]
            (root / "a.tif").write_bytes(b"source two")
            self.assertNotEqual(original, batch.fingerprint(config, root))


if __name__ == "__main__":
    unittest.main()
