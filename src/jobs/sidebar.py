"""Read ten sidebar entries at a time from the local Parquet snapshot."""
from functools import lru_cache
from pathlib import Path
import gzip
import hashlib
import json
from datetime import datetime, timezone

PAGE = 10


@lru_cache(maxsize=1)
def activity(db):
    # Local preview uses the downloaded files. Production sets up merged views.
    if not db.execute("SELECT count(*) FROM duckdb_views() WHERE view_name='comments'").fetchone()[0]:
        for table in ('comments', 'documents', 'dockets'):
            db.execute(f"CREATE VIEW {table} AS SELECT * FROM 'research/regulations-gov/{table}.parquet'")
    # Cache only docket-level aggregates, never the underlying comment bodies.
    db.execute("""
        CREATE OR REPLACE TABLE sidebar_activity AS
        WITH posts AS (
            SELECT docket_id, posted_date
            FROM comments
            WHERE posted_date IS NOT NULL AND docket_id IS NOT NULL
        ), latest AS (SELECT max(posted_date) AS stamp FROM posts)
        SELECT docket_id, max(posted_date) AS last_post,
               count(*) FILTER (WHERE posted_date > strftime(
                   (stamp::TIMESTAMPTZ AT TIME ZONE 'UTC') - INTERVAL '7 days', '%Y-%m-%dT%H:%M:%SZ')) AS mentions
        FROM posts CROSS JOIN latest GROUP BY docket_id
    """)
    return db.execute("SELECT max(last_post) FROM sidebar_activity").fetchone()[0]


def sidebar(db, params):
    section = params['section']
    offset = max(0, int(params.get('offset', 0)))
    activity(db)
    base = "dockets"
    args = []
    stamp = None
    if section == 'agencies':
        sql = f"""SELECT agency_code AS id, count(*) AS amount FROM {base}
                  GROUP BY agency_code ORDER BY agency_code"""
    elif section == 'agency':
        sql = f"""SELECT docket_id AS id, title FROM {base}
                  WHERE agency_code = ? ORDER BY modify_date DESC NULLS LAST, docket_id"""
        args.append(params['agency'])
    elif section in ('recent', 'trending'):
        stamp = activity(db)
        ranking = 'ORDER BY last_post DESC, docket_id'
        if section == 'trending':
            orders = {
                'comments': 'mentions DESC, last_post DESC, docket_id',
                'latest': 'last_post DESC, mentions DESC, docket_id',
                'title': "lower(coalesce(nullif(title, ''), docket_id)), docket_id",
            }
            ranking = 'WHERE mentions > 0 ORDER BY ' + orders.get(params.get('sort'), orders['comments'])
        sql = f"""SELECT docket_id AS id, title, last_post AS posted, mentions
                  FROM sidebar_activity LEFT JOIN {base} USING(docket_id) {ranking}"""
    elif section == 'closing':
        sql = f"""WITH deadlines AS (
                    SELECT docket_id, min(comment_end_date) AS deadline
                    FROM documents
                    WHERE comment_end_date > strftime(now() AT TIME ZONE 'UTC', '%Y-%m-%dT%H:%M:%SZ')
                      AND (comment_start_date IS NULL OR try_cast(comment_start_date AS TIMESTAMPTZ) <= now())
                      AND NOT coalesce(try_cast(withdrawn AS BOOLEAN), false)
                      AND docket_id IS NOT NULL GROUP BY docket_id)
                  SELECT docket_id AS id, title, deadline FROM deadlines
                  LEFT JOIN {base} USING(docket_id) ORDER BY deadline, docket_id"""
    else:
        return None
    size = params.get('_limit', PAGE)
    result = db.cursor().execute(sql + " LIMIT ? OFFSET ?", [*args, size + 1, offset])
    keys = [field[0] for field in result.description]
    rows = [dict(zip(keys, row)) for row in result.fetchall()]
    return {'rows': rows[:size], 'more': len(rows) > size, 'asOf': stamp}


def snapshot(db):
    data = {"asOf": activity(db), "updatedAt": datetime.now(timezone.utc).isoformat()}
    for section in ("agencies", "recent", "trending", "closing"):
        data[section] = sidebar(db, {"section": section, "_limit": 500 if section == "recent" else 100000})["rows"]
    if not data["asOf"] or not all(data[k] for k in ("agencies", "recent", "trending")):
        raise ValueError("Incomplete discovery snapshot")
    return data


def export_snapshot(db, path):
    Path(path).write_text(json.dumps(snapshot(db), ensure_ascii=False, separators=(",", ":")) + "\n")


# Reuse a narrow version of each baseline instead of downloading comment bodies
# every twelve hours. The content hashes also invalidate it on a historical reset.
FIELDS = {
    "comments": "comment_id,docket_id,posted_date",
    "dockets": "docket_id,title,agency_code,modify_date",
    "documents": "document_id,docket_id,comment_start_date,comment_end_date,withdrawn",
}


def publish(bucket, root, deltas):
    import duckdb
    from src.jobs.archive import catalog, materialize
    from src.jobs.history import put, upload

    baseline = json.loads(bucket.download("baseline.json"))["objects"]
    version = hashlib.sha256(json.dumps([baseline, FIELDS], sort_keys=True).encode()).hexdigest()[:24]
    folder = "search/sidebar"
    key = version + ".json"
    compact = root / "sidebar"
    compact.mkdir(exist_ok=True, parents=True)
    if any(item["name"] == key for item in bucket.list(folder, {"search": key})):
        parts = json.loads(bucket.download(folder + "/" + key))
        materialize(bucket, compact, parts)
    else:
        parts = {}
        with duckdb.connect() as db:
            for table, fields in FIELDS.items():
                inputs = {k: v for k, v in baseline.items() if k.startswith(table)}
                materialize(bucket, root, inputs)
                paths = [str(root / k) for k in inputs]
                path = compact / (table + ".parquet")
                db.execute(f"""COPY (SELECT {fields} FROM read_parquet({paths!r},union_by_name=true))
                    TO ? (FORMAT parquet, COMPRESSION zstd)""", [str(path)])
                parts[path.name] = upload(bucket, path)
                # Avoid stale checksum markers if the same workspace is reused.
                (compact / (path.name + ".sha256")).write_text(json.dumps(parts[path.name]))
        put(bucket, folder + "/" + key, json.dumps(parts).encode())

    # Reuse overlay files already verified by search_refresh, including tombstones.
    materialize(bucket, root, deltas)
    for name in deltas:
        (compact / name).unlink(missing_ok=True)
        (compact / name).symlink_to((root / name).resolve())
    catalog(compact, [*parts, *deltas])
    with duckdb.connect(str(compact / "history.duckdb")) as db:
        db.execute("SET threads=3; SET memory_limit='2500MB'")
        data = snapshot(db)
        from src.jobs.reports import report, publish_reports
        metrics = report(db, data)
    payload = gzip.compress(json.dumps(data, separators=(",", ":")).encode(), mtime=0)
    put(bucket, "search/live-sidebar.gz", payload)
    publish_reports(bucket, metrics, put)
    print("Published sidebar", data["updatedAt"], "latest posting", data["asOf"],
          "trending", len(data["trending"]))
