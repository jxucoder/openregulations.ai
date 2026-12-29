"""Publish text changes and ID remapping atomically with the comments manifest."""
import gzip
import hashlib
import json
import os
import re
import shutil
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb
import zstandard as zstd

from src.jobs.derived import ROOT, SHARDS, inventory, pack_rows, restore
from src.jobs.fulltext import PARTS, base_path, original, read_pack, tokenize
from src.jobs.fulltext_merge import reduce_files
from src.jobs.history import put, retry
from src.jobs.mirrulations import inventory_files, latest_inventory
from src.jobs.search_index import encode


def verify(bucket, root):
    def check(i):
        key = f"search/{root}/terms/{i}.gz"
        head = json.loads(gzip.decompress(retry(lambda: bucket.download(key))))["head"]
        if not head:
            raise RuntimeError("Missing text partition")
    with ThreadPoolExecutor(5) as pool:
        list(pool.map(check, range(PARTS)))


def changes(db, plans, stamp, current):
    db.execute("CREATE TABLE initial AS SELECT * FROM read_parquet(?)", [plans])
    if current == stamp:
        db.execute("CREATE VIEW inventory AS SELECT * FROM initial")
        db.execute("CREATE TABLE affected(id VARCHAR)")
    else:
        with inventory_files(current) as files:
            inventory(db, files)
        # Also invalidate removals and replacements. One modified extraction
        # requires all current attachment terms for just its parent comment.
        db.execute("""CREATE TABLE affected AS SELECT DISTINCT coalesce(i.id,b.id) id
            FROM initial b FULL JOIN inventory i USING(key)
            WHERE b.e_tag IS DISTINCT FROM i.e_tag OR b.size IS DISTINCT FROM i.size""")
    db.execute("INSERT INTO affected SELECT id FROM recent")
    return db.execute("""SELECT key,size,e_tag FROM inventory SEMI JOIN affected USING(id)
                         ORDER BY key""").fetchall()


def delta_rows(bucket, rows, state, tmp):
    # Retain immutable batches. Fetch only missing (key, ETag) pairs from S3.
    needed = {key: tag for key, _, tag in rows}
    prior = {key: tag for batch in state for key, tag in batch["versions"]}
    missing = [r for r in rows if prior.get(r[0]) != r[2]]
    print("Changed parent files", len(rows), "new downloads", len(missing))
    with ThreadPoolExecutor(10) as pool:
        for start in range(0, len(missing), 3000):
            batch = missing[start:start+3000]
            hashes = pack_rows(bucket, batch, tmp / "new.zst", pool)
            state.append(dict(versions=[[k, t] for k, _, t in batch], hashes=hashes))
    for batch in reversed(state):
        tags = dict(batch["versions"])
        if not any(needed.get(k) == tag for k, tag in tags.items()):
            continue
        for key, text in read_pack(bucket, batch["hashes"], tmp / "delta.zst"):
            if key in needed and needed[key] == tags[key]:
                del needed[key]
                yield key.rsplit("/", 1)[-1].split("_attachment_")[0], text
    if needed:
        raise RuntimeError("Missing text delta")


def raw_terms(tmp, name, rows):
    folder = tmp / name
    tokenize(folder, rows)
    output = tmp / (name + ".raw")
    with output.open("wb") as out:
        for i in range(PARTS):
            with (folder / str(i)).open("rb") as src:
                with zstd.ZstdDecompressor().stream_reader(src, read_across_frames=True) as reader:
                    shutil.copyfileobj(reader, out)
    return output


def update(bucket, meta, old, stamp):
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}-\d{2}Z", stamp):
        raise ValueError("Invalid inventory timestamp")
    root = base_path(meta, stamp)
    previous = old.get("full", {})
    if previous.get("root") != root:
        verify(bucket, root)
        previous = {}
    current = latest_inventory()[0]
    extra = meta.get("extra", {})
    version = hashlib.sha256(encode([root, current, extra.get("prefix")])).hexdigest()[:24]
    prefix = "search/" + root + "/changes/" + version
    if previous.get("prefix") == prefix:
        meta["full"] = previous
        return
    if current < previous.get("current", stamp):
        raise RuntimeError("Inventory went backwards")
    state = []
    if previous:
        state = json.loads(gzip.decompress(bucket.download(previous["prefix"] + "/state.gz")))
    with TemporaryDirectory() as folder, duckdb.connect() as db:
        tmp = Path(folder)
        db.execute("SET memory_limit='3GB'")
        if extra:
            path = tmp / "recent.parquet"
            restore(bucket, path, extra["recent"])
            db.execute("CREATE TABLE recent AS SELECT * FROM read_parquet(?)", [str(path)])
        else:
            db.execute("CREATE TABLE recent(id VARCHAR,n INTEGER,body VARCHAR,visible BOOLEAN)")

        def plan(shard):
            hashes = json.loads(retry(lambda: bucket.download(f"{ROOT}/{stamp}/{shard}/plan.json")))
            path = tmp / f"plan-{shard}.parquet"
            restore(bucket, path, hashes)
            return str(path)

        with ThreadPoolExecutor(5) as pool:
            plans = list(pool.map(plan, range(SHARDS)))
        rows = changes(db, plans, stamp, current)
        mapping = tmp / "ids.parquet"
        original(bucket, mapping, meta["mapping"])
        affected = dict(db.execute("""SELECT id,n FROM read_parquet(?)
            SEMI JOIN affected USING(id) ANTI JOIN recent USING(id)""", [str(mapping)]).fetchall())
        removed = sorted(affected.values())
        count = meta["count"]
        affected.update({ident: count+n for ident, n in db.execute("SELECT id,n FROM recent WHERE visible").fetchall()})
        body = raw_terms(tmp, "comments", ((count+n, text.encode()) for n, text in
                         db.execute("SELECT n,body FROM recent WHERE visible").fetchall()))
        files = raw_terms(tmp, "files", ((affected[ident], data) for ident, data in
                          delta_rows(bucket, rows, state, tmp) if ident in affected))
        head = reduce_files(bucket, prefix, count + extra.get("count", 0), [body, files])
        put(bucket, prefix + "/state.gz", gzip.compress(encode(state), 1, mtime=0))
        meta["full"] = dict(root=root, stamp=stamp, current=current, prefix=prefix,
                            head=head, removed=removed)
        print("Full text ready", stamp, current, "updated baseline attachment sets", len(removed))


def expire_indexes(bucket, live, previous):
    """Retain two generations of derived search blocks, preserving the source archive."""
    if not live or live.get("prefix") == previous.get("prefix"):
        return
    parent = "search/" + live["root"] + "/changes"
    keep = {live["prefix"], previous.get("prefix")}
    for entry in bucket.list(parent):
        name = entry["name"]
        path = parent + "/" + name
        if path in keep or not re.fullmatch("[a-f0-9]{24}", name):
            continue
        while contents := bucket.list(path):
            parts = [path + "/" + obj["name"] for obj in contents
                     if obj["name"].isdigit() or obj["name"] == "state.gz"]
            if not parts:
                break
            bucket.remove(parts)
