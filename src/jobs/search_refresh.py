"""Rebuild only the overlay of incremental records, then swap one manifest."""
import gzip
import hashlib
import json
import os
import re
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo

import duckdb

from src.db import get_client
from src.jobs.archive import materialize
from src.jobs.history import TABLES, put, retry, storage
from src.jobs.search_index import build, encode, projection


def overlay(db, bucket, root, table, base, files, prefix):
    ident = TABLES[table]
    materialize(bucket, root, files)
    paths = [str(root / k) for k in files]
    # A withdrawn record may contain only its ID. Retain the same schema even
    # when every object in a small incremental batch has missing fields.
    nulls = ",".join(f"NULL::VARCHAR AS {k}" for k in set(projection(table).values()) | {"comment", "abstract"})
    db.execute(f"""CREATE TABLE changes AS
        SELECT {nulls} WHERE false UNION ALL BY NAME
        (SELECT * EXCLUDE(filename) FROM read_parquet({paths!r}, union_by_name=true, filename=true)
         QUALIFY row_number() OVER (PARTITION BY {ident} ORDER BY
           regexp_extract(filename, '-([0-9]+)[.]parquet$',1)::BIGINT DESC)=1)""")
    # Only the compact ID map is needed from the baseline, never the text archive.
    maps = root / "maps"
    maps.mkdir(exist_ok=True)
    materialize(bucket, maps, {table + ".parquet": base["mapping"]})
    removed = db.execute(f"""SELECT n FROM read_parquet(?) SEMI JOIN changes
        ON id=upper({ident}) ORDER BY n""", [str(maps / (table + ".parquet"))]).fetchall()
    extra = build(db, bucket, table, prefix, "SELECT * FROM changes", root / "overlay.parquet",
                  group_comments=table == "comments")
    if table == "comments":
        from src.jobs.derived import save
        recent = root / "recent.parquet"
        db.execute("""COPY (SELECT comment_id AS id, n,
                    concat_ws(' ',agency_code,title,organization,comment) AS body,
                    (title IS NOT NULL OR comment IS NOT NULL OR posted_date IS NOT NULL) AS visible
                    FROM ordered JOIN (SELECT comment_id,comment FROM changes) USING(comment_id))
                    TO ? (FORMAT parquet, COMPRESSION zstd)""", [str(recent)])
        extra["recent"] = save(bucket, recent)
    extra.update(removed=[n for n, in removed])
    return extra


def prepare(bucket, meta):
    # Store Eastern calendar days once instead of parsing thousands of timestamps
    # per search in the Worker. Keep the deadline lists in a single sorted block.
    if "due" in meta and "calendar" not in meta:
        part, start, length = meta["due"]
        data = retry(lambda: bucket.download(f"{meta['prefix']}/{part}"))
        deadlines = json.loads(gzip.decompress(data[start:start + length]))
        eastern = ZoneInfo("America/New_York")
        calendar = {}
        for stamp, rows in sorted(deadlines.items()):
            when = datetime.fromisoformat(stamp).astimezone(eastern)
            calendar.setdefault(when.date().isoformat(), []).extend(rows)
        value = gzip.compress(encode(calendar), 1, mtime=0)
        put(bucket, meta["prefix"] + "/calendar", value)
        meta["calendar"] = ["calendar", 0, len(value)]


def refresh():
    bucket = storage(get_client().client)
    root = Path("research/search")
    root.mkdir(exist_ok=True, parents=True)
    base = json.loads(bucket.download("search/base.json"))
    entries = {item["name"] for item in bucket.list("search")}
    previous = json.loads(bucket.download("search/live.json")) if "live.json" in entries else {}
    files = {}
    offset = 0
    while runs := bucket.list("runs", {"offset": offset, "limit": 100}):
        offset += len(runs)
        for item in runs:
            if re.fullmatch(r"\d+\.json", item["name"]):
                files.update(json.loads(bucket.download("runs/" + item["name"])))
    live = {}
    for table in TABLES:
        meta = base[table]
        parts = {name: hashes for name, hashes in sorted(files.items()) if name.startswith(table + "-")}
        version = hashlib.sha256(encode([meta["prefix"], parts])).hexdigest()[:20]
        if table == "comments":
            version = hashlib.sha256(("text-groups-v1" + version).encode()).hexdigest()[:20]
        prefix = f"search/updates/{version}/{table}"
        prior = previous.get(table, {}).get("extra", {})
        if parts:
            if prior.get("prefix") == prefix:
                meta["extra"] = prior
            else:
                with duckdb.connect() as db:
                    meta["extra"] = overlay(db, bucket, root, table, meta, parts, prefix)
        if previous.get(table, {}).get("prefix") == meta["prefix"] and "calendar" in previous[table]:
            meta["calendar"] = previous[table]["calendar"]
        if table == "comments":
            group_path = meta["prefix"] + "/bodies-v1"
            if any(item["name"] == "meta.json" for item in bucket.list(group_path, {"search": "meta.json"})):
                meta["groups"] = json.loads(bucket.download(group_path + "/meta.json"))
        prepare(bucket, meta)
        if "extra" in meta:
            prepare(bucket, meta["extra"])
        live[table] = meta
        extra = meta.get("extra", {})
        print(table, meta["count"] + extra.get("count", 0) - len(extra.get("removed", [])), "searchable")
    old = previous.get("comments", {})
    stamp = os.environ.get("ACTIVATE_TEXT") or old.get("full", {}).get("stamp")
    if stamp:
        from src.jobs.fulltext_update import update
        update(bucket, live["comments"], old, stamp)
    for table, meta in live.items():
        payload = gzip.compress(encode(meta), 1, mtime=0)
        put(bucket, f"search/live-{table}.gz", payload)
    put(bucket, "search/live.json", encode(live))
    # The sync workflow publishes discovery after the search index is current.
    if os.environ.get("REFRESH_SIDEBAR") == "1":
        from src.jobs.sidebar import publish
        publish(bucket, root, files)
    if stamp:
        from src.jobs.fulltext_update import expire_indexes
        expire_indexes(bucket, live["comments"]["full"], old.get("full", {}))
    # Keep the last published overlay for in-flight requests. Remove older parts.
    keep = {v["extra"]["prefix"] for data in (previous, live) for v in data.values() if "extra" in v}
    for item in bucket.list("search/updates"):
        version = item["name"]
        if not re.fullmatch("[0-9a-f]{20}", version):
            continue
        parent = "search/updates/" + version
        for sub in bucket.list(parent):
            path = parent + "/" + sub["name"]
            if path not in keep and sub["name"] in TABLES:
                while batch := bucket.list(path):
                    keys = [path + "/" + b["name"] for b in batch if b["name"].isdigit() or b["name"] == "calendar"]
                    if not keys:
                        break
                    retry(lambda: bucket.remove(keys))


if __name__ == "__main__":
    refresh()
