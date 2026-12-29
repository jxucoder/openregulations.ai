import gzip
import json
import unittest
from tempfile import TemporaryDirectory
from pathlib import Path
import duckdb
from src.jobs import history, sidebar


class Store(dict):
    def list(self, path, options):
        return [{"name": k.split("/")[-1]} for k in self if k.startswith(path + "/")]

    def upload(self, key, data, options):
        self[key] = data

    def download(self, key):
        return self[key]


class SidebarTest(unittest.TestCase):
    def test_merge_withdrawal_and_reuse(self):
        with TemporaryDirectory() as tmp, duckdb.connect() as db:
            root = Path(tmp)
            store = Store()

            def save(name, rows):
                path = root / name
                history.save_rows(db, path, rows)
                return history.upload(store, path)

            objects = {
                "comments.parquet": save("comments.parquet", [
                    dict(comment_id=str(i), docket_id="A", posted_date=f"2026-04-{i:02}T00:00:00Z", comment="PRIVATE")
                    for i in range(1, 9)]),
                "dockets.parquet": save("dockets.parquet", [
                    dict(docket_id="A", title="Air", agency_code="EPA", modify_date=None)]),
                "documents.parquet": save("documents.parquet", [
                    dict(document_id="D", docket_id="A", comment_start_date=None,
                         comment_end_date="2099-02-01T00:00:00Z", withdrawn="false")]),
            }
            store["baseline.json"] = json.dumps({"objects": objects}).encode()
            sidebar.publish(store, root, {})
            def result():
                return json.loads(gzip.decompress(store["search/live-sidebar.gz"]))
            self.assertEqual(result()["trending"][0]["mentions"], 7)
            self.assertEqual(len(result()["closing"]), 1)
            del store["objects/" + objects["comments.parquet"][0]]
            deltas = {
                "comments-1.parquet": save("comments-1.parquet", [dict(comment_id="8", docket_id="A")]),
                "documents-1.parquet": save("documents-1.parquet", [dict(document_id="D", withdrawn="true")]),
                "dockets-2.parquet": save("dockets-2.parquet", [dict(docket_id="A", title="Updated", agency_code="EPA")]),
            }
            other = root / "second"
            sidebar.publish(store, other, deltas)
            self.assertEqual(result()["recent"][0]["title"], "Updated")
            self.assertTrue(result()["asOf"].startswith("2026-04-07"))
            self.assertEqual(result()["closing"], [])
            self.assertNotIn("PRIVATE", str(result()))
