"""Read ten sidebar entries at a time from the local Parquet snapshot."""
from functools import lru_cache

PAGE = 10


@lru_cache(maxsize=1)
def activity(db):
    # Cache only docket-level aggregates, never the underlying comment bodies.
    db.execute("""
        CREATE OR REPLACE TABLE sidebar_activity AS
        WITH posts AS (
            SELECT docket_id, posted_date
            FROM 'research/regulations-gov/comments.parquet'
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
    base = "'research/regulations-gov/dockets.parquet'"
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
                    FROM 'research/regulations-gov/documents.parquet'
                    WHERE comment_end_date > strftime(now() AT TIME ZONE 'UTC', '%Y-%m-%dT%H:%M:%SZ')
                      AND (comment_start_date IS NULL OR try_cast(comment_start_date AS TIMESTAMPTZ) <= now())
                      AND NOT coalesce(try_cast(withdrawn AS BOOLEAN), false)
                      AND docket_id IS NOT NULL GROUP BY docket_id)
                  SELECT docket_id AS id, title, deadline FROM deadlines
                  LEFT JOIN {base} USING(docket_id) ORDER BY deadline, docket_id"""
    else:
        return None
    result = db.cursor().execute(sql + " LIMIT ? OFFSET ?", [*args, PAGE + 1, offset])
    keys = [field[0] for field in result.description]
    rows = [dict(zip(keys, row)) for row in result.fetchall()]
    return {'rows': rows[:PAGE], 'more': len(rows) > PAGE, 'asOf': stamp}


def export_snapshot(db, path):
    """Ship a dated discovery list for Pages without distributing comment text."""
    import json
    from pathlib import Path

    data = {"asOf": activity(db)}
    for section in ("agencies", "recent", "trending", "closing"):
        entries = []
        while True:
            batch = sidebar(db, {"section": section, "offset": len(entries)})
            entries.extend(batch["rows"])
            if not batch["more"] or (section == "recent" and len(entries) >= 500):
                break
        data[section] = entries
    Path(path).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")
