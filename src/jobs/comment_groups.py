"""Index complete, substantive comment bodies by docket and immutable search row."""
import gzip
import hashlib
import json
from itertools import groupby
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb

from src.db import get_client
from src.jobs.fulltext import original
from src.jobs.history import put, storage
from src.jobs.search_index import Pack, batches, directory, encode


def group_index(db, pack, source):
    # Hash before sorting. Never treat a shared introduction or an attachment
    # placeholder as an endorsement. Preserve case, punctuation and signatures.
    cursor = db.execute(f"""
        WITH bodies AS (
          SELECT upper(docket_id) AS docket, n,
                 trim(regexp_replace(comment, '\\s+', ' ', 'g')) AS body
          FROM ({source})
          WHERE posted_date IS NOT NULL AND docket_id IS NOT NULL
            AND length(comment) >= 100
        )
        SELECT docket, left(sha256(body), 32) AS fingerprint, n FROM bodies
        WHERE length(body) >= 100 ORDER BY docket, fingerprint, n
    """)

    return write_groups(cursor, pack)


def write_groups(cursor, pack):
    def blocks():
        records = (row for batch in batches(cursor, 16384) for row in batch)
        for docket, rows in groupby(records, lambda row: row[0]):
            # Keep singletons too: a later overlay may contain the second copy.
            groups = [[digest, *(r[2] for r in copies)]
                      for digest, copies in groupby(rows, lambda row: row[1])]
            yield docket, pack.block(groups)

    return directory(pack, blocks(), 512)


def baseline_index(db, pack, root, files, mapping):
    # Keep each pass bounded. In particular never join or sort the 32 GB of
    # variable-length comment strings. The Worker serves up to 50k rows/docket.
    db.execute("CREATE VIEW source AS SELECT * FROM read_parquet(" + repr(files) + ",union_by_name=true)")
    db.execute("""CREATE TEMP TABLE eligible AS SELECT docket_id FROM source
        WHERE docket_id IS NOT NULL GROUP BY docket_id HAVING count(*)<=50000""")
    keys = str(root / "keys.parquet")
    rows = str(root / "rows.parquet")
    db.execute("""COPY (WITH texts AS (
        SELECT upper(comment_id) id, upper(docket_id) docket,
        trim(regexp_replace(translate(comment, E'\\t\\r\\n\\f', '    '), '  +', ' ', 'g')) AS body
        FROM source SEMI JOIN eligible USING(docket_id)
        WHERE posted_date IS NOT NULL AND length(comment)>=100)
        SELECT id,docket,unhex(left(sha256(body),32)) AS digest FROM texts WHERE length(body)>=100)
        TO ? (FORMAT parquet)""", [keys])
    print("Matching compact identifiers")
    db.execute("""COPY (SELECT docket,digest,n FROM read_parquet(?) JOIN
        (SELECT * FROM read_parquet(?) WHERE digest IS NOT NULL) USING(id))
        TO ? (FORMAT parquet)""", [str(mapping), keys, rows])
    print("Packing matching submissions")
    cursor = db.execute("""SELECT docket,lower(hex(digest)),n FROM read_parquet(?)
        ORDER BY docket,digest,n""", [rows])
    return write_groups(cursor, pack)


def main():
    bucket = storage(get_client().client)
    base = json.loads(bucket.download("search/base.json"))["comments"]
    objects = json.loads(bucket.download("baseline.json"))["objects"]
    if not base["prefix"].startswith("search/v1/" + hashlib.sha256(encode(objects)).hexdigest()[:16]):
        raise ValueError("Baseline changed")
    prefix = base["prefix"] + "/bodies-v1"
    with TemporaryDirectory() as tmp, duckdb.connect() as db:
        db.execute("SET memory_limit='4GB'")
        db.execute("SET threads=1")
        db.execute("SET preserve_insertion_order=false")
        mapping = Path(tmp) / "ids.parquet"
        original(bucket, mapping, base["mapping"])
        print("Reading baseline")
        files = []
        for name, hashes in objects.items():
            if name.startswith("comments"):
                path = Path(tmp) / name
                original(bucket, path, hashes)
                files.append(str(path))
        print("Building docket groups")
        pack = Pack(bucket, prefix)
        index = baseline_index(db, pack, Path(tmp), files, mapping)
        pack.close()
        print("Published", pack.part, "parts")
        groups = {"prefix": prefix, "ids": index}
        put(bucket, prefix + "/meta.json", encode(groups))
        # The baseline workflow shares the refresh concurrency group. Activate
        # only against exactly the same baseline, keeping the live overlay.
        live = json.loads(gzip.decompress(bucket.download("search/live-comments.gz")))
        if live["prefix"] != base["prefix"]:
            raise ValueError("Search baseline changed during grouping")
        live["groups"] = groups
        put(bucket, "search/live-comments.gz", gzip.compress(encode(live), 1, mtime=0))


if __name__ == "__main__":
    main()
