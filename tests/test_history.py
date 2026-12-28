import hashlib
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import duckdb

from src.jobs import archive, history


class ArchiveTest(unittest.TestCase):
    def test_missing_versions_and_empties(self):
        with TemporaryDirectory() as root, duckdb.connect() as db:
            path = Path(root)
            keys = path / "inventory.parquet"
            source = path / "dockets.parquet"
            history.save_rows(db, source, [{"docket_id": "A"}])
            history.save_rows(db, keys, [
                dict(key=f"raw-data/Z/Z/text-Z/docket/{key}.json", size=size, last_modified_date=i)
                for i, (key, size) in enumerate([("A", 1), ("B", 2), ("B%281%29", 3), ("C", 0)])
            ])
            result = history.missing(db, [str(keys)], "dockets", source)
            self.assertEqual([size for _, size in result], ["3", "0"])

    def test_query_uses_latest_run_and_preserves_other_ids(self):
        with TemporaryDirectory() as root, duckdb.connect() as db:
            root = Path(root)
            for t, field in history.TABLES.items():
                history.save_rows(db, root / (t + ".parquet"), [{field: "001", "title": "old"}])
            history.save_rows(db, root / "comments-9.parquet", [
                {"comment_id": "001", "title": "earlier"}, {"comment_id": "002", "title": "ok"}])
            history.save_rows(db, root / "comments-12.parquet", [{"comment_id": "001", "title": "new"}])
            archive.catalog(root, [p.name for p in root.glob("*.parquet")])
            with duckdb.connect(str(root / "history.duckdb")) as catalog:
                self.assertEqual(catalog.execute("select * from comments order by 1").fetchall(),
                                 [("001", "new"), ("002", "ok")])

    def test_corrupt_chunk_never_replaces_file(self):
        with TemporaryDirectory() as root:
            root = Path(root)
            path = root / "documents.parquet"
            path.write_bytes(b"previous")
            bucket = Mock()
            bucket.download.return_value = b"wrong"
            with self.assertRaises(ValueError):
                archive.materialize(bucket, root, {path.name: [hashlib.sha256(b"next").hexdigest()]})
            self.assertEqual(path.read_bytes(), b"previous")

    @patch("src.jobs.history.time.sleep")
    def test_resume_after_read_failure(self, sleep):
        bucket = Mock()
        bucket.download.side_effect = [OSError("interrupted"), b"stored"]
        sha = hashlib.sha256(b"stored").hexdigest()
        with TemporaryDirectory() as root:
            path = Path(root) / "comments.parquet"
            path.write_bytes(b"stored")
            self.assertEqual(history.upload(bucket, path, {sha}), [sha])
        bucket.upload.assert_not_called()
        sleep.assert_called_once_with(1)
