import gzip
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb

from src.jobs import history, search_index, search_refresh


class MemoryBucket(dict):
    def upload(self, path, data, options):
        self[path] = data

    def download(self, path):
        return self[path]

    def block(self, meta, pointer):
        part, start, size = pointer
        raw = self[f"{meta['prefix']}/{part}"][start:start + size]
        return json.loads(gzip.decompress(raw))


class SearchTest(unittest.TestCase):
    def test_sort_does_not_reassign_text_and_updates_replace_older_versions(self):
        with TemporaryDirectory() as folder, duckdb.connect() as db:
            root, store = Path(folder), MemoryBucket()
            mapping = root / "map.parquet"
            source = """SELECT 'EPA-' || i AS comment_id, 'EPA' AS agency_code,
                'EPA-0001' AS docket_id, 'Clean Air' AS title, NULL AS modify_date,
                '2026-01-' || (10+i%10) || 'T05:00:00Z' AS posted_date,
                'Public Submission' AS document_type, NULL AS organization,
                NULL AS receive_date, 'body ' || i AS comment, 'private' AS email
                FROM range(600) t(i)"""
            meta = search_index.build(db, store, "comments", "search/base", source, mapping)
            meta["mapping"] = history.upload(store, mapping)
            self.assertNotIn("email", meta["fields"])
            rows = store.block(meta, meta["rows"][0][1])
            texts = store.block(meta, meta["texts"][0][1])
            for ptr in rows.values():
                for row in store.block(meta, ptr):
                    src = row[-1]
                    body = store.block(meta, texts[str(src // 64)])[src % 64]
                    self.assertEqual(body, "body " + row[0].split("-")[1])
            changes = {}
            for run in [9, 12]:
                part = root / f"comments-{run}.parquet"
                history.save_rows(db, part, [{"comment_id": "EPA-19", "title": f"Run {run}"}])
                changes[part.name] = history.upload(store, part)
            extra = search_refresh.overlay(db, store, root, "comments", meta, changes, "search/update")
            self.assertEqual(extra["count"], 1)
            self.assertEqual(extra["removed"], [store.block(meta, meta["ids"][0][1])["EPA-19"]])
            block = store.block(extra, extra["rows"][0][1])["0"]
            self.assertEqual(store.block(extra, block)[0][extra["fields"].index("title")], "Run 12")

    def test_deadlines_use_eastern_date(self):
        store = MemoryBucket()
        pack = search_index.Pack(store, "search/docs")
        meta = {"prefix": pack.prefix, "due": pack.block({"2026-07-02T03:59:59Z": [0]})}
        pack.close()
        search_refresh.prepare(store, meta)
        self.assertEqual(store.block(meta, meta["calendar"]), {"2026-07-01": [0]})
