"""Public UTC posting counts from the same merged catalog as discovery."""
from datetime import date, timedelta
import gzip
import json


def report(db, sidebar):
    end = date.fromisoformat(sidebar['asOf'][:10])
    days = [(end - timedelta(days=i)).isoformat() for i in reversed(range(21))]
    rows = db.execute("""
        WITH counts AS (
          SELECT docket_id, left(posted_date,10) AS day, count(*) AS n
          FROM comments WHERE docket_id IS NOT NULL AND posted_date >= ?
          GROUP BY 1,2
        )
        SELECT docket_id, day, n, title FROM counts LEFT JOIN dockets USING(docket_id)
        ORDER BY n DESC, docket_id, day
    """, [days[0]]).fetchall()
    series = {}
    for key, day, n, title in rows:
        series.setdefault(key, {'title': title or key, 'counts': [0]*len(days)})['counts'][days.index(day)] = n
    edition = min(end, date.fromisoformat(sidebar['updatedAt'][:10]) - timedelta(days=1))
    return dict(version=1, edition=edition.isoformat(), updatedAt=sidebar['updatedAt'], days=days, series=series,
                closing=sidebar['closing'][:3])


def publish_reports(bucket, data, put):
    blob = gzip.compress(json.dumps(data, separators=(',', ':')).encode(), mtime=0)
    day = data['edition']
    folder = 'search/editions'
    name = day + '.gz'
    if not any(item['name'] == name for item in bucket.list(folder, {'search': name})):
        put(bucket, folder + '/' + name, blob)
        edition = blob
    else:
        edition = bucket.download(folder + '/' + name)
    put(bucket, 'search/daily-report.gz', edition)
    put(bucket, 'search/live-report.gz', blob)
