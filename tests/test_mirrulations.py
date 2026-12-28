import unittest
from datetime import datetime, timezone
from unittest.mock import Mock, patch

import duckdb

from src.jobs import mirrulations as m


class MirrorTest(unittest.TestCase):
    now = datetime(2026, 12, 27, tzinfo=timezone.utc)

    def test_inventory_filters(self):
        with m.TemporaryDirectory() as folder:
            path = folder + "/example.parquet"
            duckdb.execute("""COPY (SELECT * FROM (VALUES
                ('raw-data/A/A-1/text-A-1/comments/A-1-1.json', TIMESTAMPTZ '2026-12-27 00:00:00+00'),
                ('raw-data/B/B-2/text-B-2/docket/B-2(32).json', TIMESTAMPTZ '2026-12-28 00:00:00+00'),
                ('raw-data/C/C-3/text-C-3/comments/C-3-1.json', TIMESTAMPTZ '2026-12-25 00:00:00+00'),
                ('raw-data/D/D-4/text-D-4/documents/D-4-1.json', TIMESTAMPTZ '2026-12-28 00:00:00+00')
            ) t(key,last_modified_date)) TO ? (FORMAT PARQUET)""", [path])
            self.assertEqual(m.inventory_dockets([path], self.now), {"A-1": "A", "B-2": "B"})

    @patch.object(m, "get")
    def test_pages_and_versions(self, get):
        def page(key, more):
            return Mock(content=f"""<ListBucketResult xmlns="s3">
                <Contents><Key>{key}</Key><LastModified>2026-12-27T00:00:00Z</LastModified></Contents>
                <IsTruncated>{more}</IsTruncated><NextContinuationToken>next</NextContinuationToken>
                </ListBucketResult>""".encode())
        get.side_effect = [page("c/id(2).json", "true"), page("c/id(11).json", "false")]
        self.assertEqual(m.versions("c/"), {"id": (self.now, 11, "c/id(11).json")})
        self.assertEqual(get.call_args.kwargs["params"]["continuation-token"], "next")

    @patch.object(m, "get")
    def test_fields(self, get):
        attrs = {"comment": "hello", "docketId": "A", "organization": "Org"}
        get.return_value.json.return_value = {"data": {
            "id": "A-1", "attributes": attrs,
            "relationships": {"attachments": {"data": [{"id": "file"}]}}}}
        row = m.comment_row(("A-1", "A", "key"))
        self.assertEqual(row["attachment_count"], 1)
        self.assertNotIn("is_form_letter", row)
        attrs["withdrawn"] = True
        self.assertIsNone(m.comment_row(("A-1", "A", "key"))["text"])
        with self.assertRaises(ValueError):
            m.comment_row(("wrong", "A", "key"))

    @patch.object(m, "versions")
    def test_no_changes(self, versions):
        versions.side_effect = [{}, {"x": (self.now - m.timedelta(days=1), 0, "x")}]
        client = Mock()
        self.assertEqual(m.sync_one(client, Mock(), "A", "A-1", self.now, self.now, True), 0)
        client.table.assert_not_called()

    @patch.object(m, "latest_inventory", return_value=("2026-12-27T01-00Z", now))
    @patch.object(m, "tracked", return_value={"A-1": "A"})
    @patch.object(m, "discover", side_effect=OSError("partial download"))
    @patch.object(m, "get_client")
    def test_partial_run_does_not_advance(self, db, *_):
        query = db.return_value.client.table.return_value.select.return_value
        query.like.return_value.eq.return_value.order.return_value.limit.return_value.execute.return_value.data = []
        with self.assertRaises(OSError):
            m.main()
        db.return_value.log_sync_complete.assert_not_called()
        db.return_value.log_sync_error.assert_called_once()
