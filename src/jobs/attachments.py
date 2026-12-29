"""Index Mirrulations comment files by record ID without copying the binaries."""
import gzip
import json
import re
from pathlib import Path

import duckdb

from src.jobs.history import put
from src.jobs.search_index import Pack, batches, directory, encode

MANIFEST = "search/live-attachments.gz"


def attachment_rows(db, files):
    # Use the actual inventory paths. File numbers can have gaps, and the
    # historical comment export often omits the attachment relationship.
    cursor = db.execute(r"""
        WITH files AS (
          SELECT split_part(key, '/', 6) AS filename, key, size
          FROM read_parquet(?)
          WHERE starts_with(key, 'raw-data/') AND size > 0
            AND split_part(key, '/', 5) = 'comments_attachments'
            AND regexp_full_match(split_part(key, '/', 6), '[\w.-]+_attachment_[0-9]+[.][a-zA-Z0-9]+')
        )
        SELECT split_part(filename, '_attachment_', 1) AS id, key, size
        FROM files ORDER BY id, try_cast(split_part(split_part(filename, '_attachment_', 2), '.', 1) AS INTEGER), key
    """, [files])
    current, items = None, []
    for batch in batches(cursor, 8192):
        for ident, key, size in batch:
            if current != ident:
                if items:
                    yield current, items
                current, items = ident, []
            items.append([key, size])
    if items:
        yield current, items


def refresh(bucket, stamp, files=None):
    from src.jobs.mirrulations import inventory_files
    previous = {}
    if any(item["name"] == Path(MANIFEST).name for item in bucket.list("search")):
        previous = json.loads(gzip.decompress(bucket.download(MANIFEST)))
        if previous["stamp"] >= stamp:
            return
    if files is None:
        with inventory_files(stamp) as paths:
            return refresh(bucket, stamp, paths)
    prefix = "search/attachments/" + stamp
    pack = Pack(bucket, prefix)
    counts = {"comments": 0, "files": 0}

    def entries(db):
        for ident, items in attachment_rows(db, files):
            counts["comments"] += 1
            counts["files"] += len(items)
            yield ident, items

    with duckdb.connect() as db:
        db.execute("SET memory_limit='3GB'")
        ids = directory(pack, entries(db), 512)
    pack.close()
    if not ids:
        raise ValueError("No comment attachments found in inventory")
    meta = dict(prefix=prefix, stamp=stamp, ids=ids, **counts)
    put(bucket, MANIFEST, gzip.compress(encode(meta), 1, mtime=0))
    print("Indexed comment attachments", stamp, counts)
    # Retain one previous generation for in-flight requests.
    for item in bucket.list("search/attachments"):
        name = item["name"]
        if name in (stamp, previous.get("stamp")) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}-\d{2}Z", name):
            continue
        path = "search/attachments/" + name
        parts = [path + "/" + obj["name"] for obj in bucket.list(path) if obj["name"].isdigit()]
        if parts:
            bucket.remove(parts)


if __name__ == "__main__":
    from src.db import get_client
    from src.jobs.history import storage
    from src.jobs.mirrulations import latest_inventory

    refresh(storage(get_client().client), latest_inventory()[0])
