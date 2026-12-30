import gzip
import json
import unittest
import duckdb

from src.jobs.reports import report, publish_reports


class ReportTests(unittest.TestCase):
    def test_counts_and_frozen_edition(self):
        with duckdb.connect() as db:
            db.execute("create table comments as select * from (values ('A','2026-03-11T01:00:00Z'),('A','2026-03-11T02:00:00Z'),('B','2026-03-12T00:00:00Z')) t(docket_id,posted_date)")
            db.execute("create table dockets as select 'A' as docket_id,'Fish' as title")
            data = report(db, dict(asOf='2026-03-12T00:00:00Z', updatedAt='2026-03-12T12:00:00Z', closing=[]))
        self.assertEqual(data['series']['A']['counts'][-3:], [0, 2, 0])
        self.assertEqual(data['edition'], '2026-03-11')

        class Bucket(dict):
            def list(self, folder, opts):
                return [{'name': key.split('/')[-1]} for key in self if key.startswith(folder+'/')]

            download = dict.__getitem__

        bucket = Bucket()
        publish_reports(bucket, data, dict.__setitem__)
        data['updatedAt'] = 'later'
        publish_reports(bucket, data, dict.__setitem__)
        self.assertNotEqual(bucket['search/daily-report.gz'], bucket['search/live-report.gz'])
        self.assertEqual(json.loads(gzip.decompress(bucket['search/live-report.gz'])), data)

    def test_digest_rechecks_consent_and_skips_stale(self):
        from datetime import datetime, timezone
        from src.jobs.digest import deliver
        day = '2026-03-11'
        data = dict(edition=day, days=[day], series={'A': dict(counts=[3])}, closing=[])
        user = dict(id='123', email_confirmed_at=day, email='test@example.org',
                    user_metadata={'openregs_digest': {'docket': 'A'}})
        sent = []
        def admin(path):
            return {'users':[user]} if '?' in path else user
        def send(*args):
            sent.append(args)
        now = datetime(2026, 3, 12, tzinfo=timezone.utc)
        deliver(data, admin, send, now)
        deliver(data, admin, send, now.replace(day=13))
        deliver(data, lambda path: admin(path) if '?' in path else dict(user, user_metadata={}), send, now)
        self.assertEqual(len(sent), 1)
        self.assertIn('3 public postings', sent[0][1])
