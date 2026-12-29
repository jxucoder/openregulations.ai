"""Mirror the public derived-data text inventory into private compressed packs."""
import hashlib
import json
import os
import re
import struct
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb
import zstandard as zstd

from src.db import get_client
from src.jobs.history import CHUNK, put, retry, storage
from src.jobs.mirrulations import get, inventory_files, latest_inventory
from src.jobs.search_index import encode

SHARDS = 16
ROOT = "derived/v1"


def blob(bucket, data):
    sha = hashlib.sha256(data).hexdigest()
    put(bucket, f"{ROOT}/objects/{sha}", data)
    return sha


def download(bucket, sha):
    if not re.fullmatch("[a-f0-9]{64}", sha):
        raise ValueError("Invalid derived-data pointer")
    data = retry(lambda: bucket.download(f"{ROOT}/objects/{sha}"))
    if hashlib.sha256(data).hexdigest() != sha:
        raise ValueError("Invalid derived-data checksum")
    return data


def save(bucket, path):
    with path.open("rb") as f:
        return [blob(bucket, data) for data in iter(lambda: f.read(CHUNK), b"")]


def restore(bucket, path, hashes):
    with path.open("wb") as out:
        for sha in hashes:
            out.write(download(bucket, sha))


def inventory(db, files):
    db.execute("""CREATE OR REPLACE TABLE inventory AS
        SELECT key, size, e_tag, split_part(split_part(key,'/',8),'_attachment_',1) AS id,
               split_part(key,'/',8) AS filename
        FROM read_parquet(?) WHERE starts_with(key,'derived-data/')
        AND split_part(key,'/',6)='comments_extracted_text'
        AND ends_with(key,'_extracted.txt') AND size>0""", [files])
    count, size = db.execute("SELECT count(*),sum(size) FROM inventory").fetchone()
    if not count:
        raise RuntimeError("Empty text inventory")
    print("Nonempty extractions", count, size, flush=True)


def prepare(bucket, stamp):
    with inventory_files(stamp) as files, duckdb.connect() as db, TemporaryDirectory() as tmp:
        inventory(db, files)
        for shard in range(SHARDS):
            path = Path(tmp) / f"{shard}.parquet"
            db.execute("""COPY (SELECT * FROM inventory WHERE hash(id)%16=?
                ORDER BY id,filename,size DESC,key) TO ? (FORMAT parquet, COMPRESSION zstd)""",
                       [shard, str(path)])
            hashes = save(bucket, path)
            put(bucket, f"{ROOT}/{stamp}/{shard}/plan.json", encode(hashes))
    with open(os.environ["GITHUB_OUTPUT"], "a") as out:
        print("stamp=" + stamp, file=out)


def fetch_file(row):
    key, size, etag = row
    if not key.startswith("derived-data/") or not key.endswith("_extracted.txt"):
        raise ValueError("Unexpected derived object")
    with get(key, stream=True) as r:
        if r.headers.get("ETag", "").strip('"') != etag:
            raise ValueError("Inventory object changed: " + key)
        data = r.content
        if len(data) != size:
            raise ValueError("Partial derived object")
        return data


def pack_rows(bucket, rows, path, pool):
    """A frame contains an ordered stream of [key length, byte length, key, text]."""
    with path.open("wb") as out, zstd.ZstdCompressor(level=5).stream_writer(out) as stream:
        start = 0
        while start < len(rows):
            end, size = start, 0
            while end < len(rows) and end-start < 96 and size < 32*1024*1024:
                size += rows[end][1]
                end += 1
            batch = rows[start:end]
            for (key, n, _), data in zip(batch, pool.map(lambda row: retry(lambda: fetch_file(row)), batch)):
                name = key.encode()
                stream.write(struct.pack("<II", len(name), n))
                stream.write(name)
                stream.write(data)
            start = end
    return save(bucket, path)


def sync_shard(bucket, stamp, shard):
    prefix = f"{ROOT}/{stamp}/{shard}"
    plan = json.loads(bucket.download(prefix + "/plan.json"))
    with TemporaryDirectory() as tmp, duckdb.connect() as db, ThreadPoolExecutor(24) as pool:
        path = Path(tmp) / "plan.parquet"
        restore(bucket, path, plan)
        cursor = db.execute("SELECT key,size,e_tag FROM read_parquet(?) ORDER BY id,filename,size DESC,key",
                            [str(path)])
        known = {x["name"] for x in bucket.list(prefix)}
        parts, count = [], 0
        while rows := cursor.fetchmany(6000):
            name = f"batch-{len(parts)}.json"
            identity = hashlib.sha256(encode(rows)).hexdigest()
            prev = json.loads(bucket.download(prefix + "/" + name)) if name in known else {}
            if prev.get("identity") != identity:
                hashes = pack_rows(bucket, rows, Path(tmp) / "pack.zst", pool)
                prev = dict(identity=identity, hashes=hashes)
                put(bucket, prefix + "/" + name, encode(prev))
            parts.append(prev["hashes"])
            count += len(rows)
            print("Archived", count, "objects", flush=True)
        put(bucket, prefix + "/complete.json", encode(dict(plan=plan, parts=parts, count=count)))


if __name__ == "__main__":
    store = storage(get_client().client)
    if "SHARD" in os.environ:
        sync_shard(store, os.environ["STAMP"], int(os.environ["SHARD"]))
    else:
        prepare(store, latest_inventory()[0])
