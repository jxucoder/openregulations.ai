"""Index complete, substantive comment bodies by docket and immutable search row."""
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

    def blocks():
        records = (row for batch in batches(cursor, 16384) for row in batch)
        for docket, rows in groupby(records, lambda row: row[0]):
            # Keep singletons too: a later overlay may contain the second copy.
            groups = [[digest, *(r[2] for r in copies)]
                      for digest, copies in groupby(rows, lambda row: row[1])]
            yield docket, pack.block(groups)

    return directory(pack, blocks(), 512)


def main():
    bucket = storage(get_client().client)
    base = json.loads(bucket.download("search/base.json"))["comments"]
    objects = json.loads(bucket.download("baseline.json"))["objects"]
    if not base["prefix"].startswith("search/v1/" + hashlib.sha256(encode(objects)).hexdigest()[:16]):
        raise ValueError("Baseline changed")
    prefix = base["prefix"] + "/bodies-v1"
    with TemporaryDirectory() as tmp, duckdb.connect() as db:
        db.execute("SET memory_limit='3GB'")
        db.execute("SET threads=2")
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
        db.execute("CREATE VIEW source AS SELECT * FROM read_parquet(" + repr(files) + ",union_by_name=true)")
        # Keep the large strings out of the ID join's build side.
        db.execute(f"CREATE VIEW ids AS SELECT * FROM read_parquet('{mapping}')")
        pack = Pack(bucket, prefix)
        index = group_index(db, pack, """SELECT docket_id, posted_date, comment, n
                            FROM source JOIN ids ON upper(comment_id)=ids.id""")
        pack.close()
        print("Published", pack.part, "parts")
        put(bucket, prefix + "/meta.json", encode({"prefix": prefix, "ids": index}))


if __name__ == "__main__":
    main()
