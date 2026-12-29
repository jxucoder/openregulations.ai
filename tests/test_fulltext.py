import os
import unittest
from contextlib import nullcontext
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import duckdb

from src.jobs import derived, fulltext_update as update
from src.jobs.fulltext import read_pack
from src.jobs.fulltext_merge import reduce_files


class MemoryBucket(dict):
    def upload(self, path, value, options):
        self[path] = value

    def download(self, path):
        return self[path]

    def block(self, meta, ptr):
        import gzip
        import json
        part, start, size = ptr
        return json.loads(gzip.decompress(self[f"{meta['prefix']}/{part}"][start:start+size]))


class FullTextTest(unittest.TestCase):
    def test_inventory_detects_replacement_and_removal(self):
        with TemporaryDirectory() as tmp, duckdb.connect() as db:
            path = Path(tmp) / "initial.parquet"
            db.execute("""COPY (SELECT * FROM (VALUES ('old',3,'a','A','file'),
                        ('rev',5,'b','B','other'),('keep',8,'z','C','keep'))
                        t(key,size,e_tag,id,filename)) TO ? (FORMAT parquet)""", [str(path)])
            db.execute("CREATE TABLE recent AS SELECT 'D' id")
            def current(db, files):
                db.execute("""CREATE TABLE inventory AS SELECT * FROM
                    (VALUES ('rev',5,'new','B','other'), ('keep',8,'z','C','keep'),
                     ('fresh',6,'added','E','new')) t(key,size,e_tag,id,filename)""")
            with patch.object(update, "inventory_files", return_value=nullcontext([])), patch.object(update, "inventory", current):
                rows = update.changes(db, [str(path)], 'old', 'new')
            self.assertEqual({r[0] for r in rows}, {'fresh', 'rev'})
            self.assertEqual(db.execute("SELECT id FROM affected ORDER BY 1").fetchall(), [('A',), ('B',), ('D',), ('E',)])

    def test_replay_downloads_only_modified_text(self):
        with TemporaryDirectory() as tmp:
            root, bucket, state = Path(tmp), MemoryBucket(), []
            rows = [('derived-data/C_attachment_1_extracted.txt',3,'abc'),
                    ('derived-data/D_attachment_2_extracted.txt',3,'def')]
            with patch.object(derived, 'fetch_file', side_effect=lambda row: row[2].encode()) as fetch:
                self.assertEqual(dict(update.delta_rows(bucket, rows, state, root)), {'C': b'abc','D': b'def'})
                rows[0] = (rows[0][0], 3, 'xyz')
                self.assertEqual(dict(update.delta_rows(bucket, rows, state, root)), {'C': b'xyz','D': b'def'})
                self.assertEqual(dict(update.delta_rows(bucket, rows[:1], state, root)), {'C': b'xyz'})
                self.assertEqual(fetch.call_count, 3)
            bucket['derived/v1/objects/' + state[0]['hashes'][0]] = b'invalid'
            with self.assertRaises(ValueError):
                list(read_pack(bucket, state[0]['hashes'], root/'bad'))

    @unittest.skipUnless(os.getenv('TOKENIZER') and os.getenv('MERGER'), 'requires compiled indexing tools')
    def test_native_index_preserves_source_and_deduplicates(self):
        with TemporaryDirectory() as tmp:
            root, bucket = Path(tmp), MemoryBucket()
            body = update.raw_terms(root, 'body', [(1,'Café clean'.encode()),(2,b'clean')])
            files = update.raw_terms(root, 'files', [(1,b'clean water water'),(1,b'Water'),(3,b'Water')])
            head = reduce_files(bucket,'search/test',1000,[body, files])
            words = bucket.block({'prefix':'search/test'}, head[0][1])
            self.assertEqual(words['café'.encode().hex()], [1])
            self.assertEqual(words[b'clean'.hex()], [1,2,-2])
            self.assertEqual(words[b'water'.hex()], [-2,-4])
