import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb

from src.jobs.attachments import attachment_rows


class AttachmentsTest(unittest.TestCase):
    def test_files_follow_comment_id_and_preserve_gaps(self):
        with TemporaryDirectory() as folder, duckdb.connect() as db:
            path = str(Path(folder) / "inventory.parquet")
            root = "raw-data/EPA/EPA-1/binary-EPA-1/comments_attachments/"
            keys = [(root + name, size) for name, size in [
                ("EPA-1-10_attachment_10.pdf", 42), ("EPA-1-10_attachment_2.docx", 80),
                ("EPA-1-10_attachment_3.pdf", 0), ("EPA-1-100_attachment_1.pdf", 17),
                ("EPA-1-10_attachment_2.pdf.bak!", 10), ("EPA-1-10.json", 9)]]
            db.execute("CREATE TABLE inventory(key VARCHAR, size BIGINT)")
            db.executemany("INSERT INTO inventory VALUES (?,?)", keys)
            db.execute("COPY inventory TO ? (FORMAT parquet)", [path])
            self.assertEqual(list(attachment_rows(db, [path])), [
                ("EPA-1-10", [list(keys[1]), list(keys[0])]),
                ("EPA-1-100", [list(keys[3])])])
