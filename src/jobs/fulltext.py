"""Build word postings against the same immutable row IDs as portal metadata."""
import hashlib
import json
import os
import struct
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb
import zstandard as zstd

from src.db import get_client
from src.jobs.derived import ROOT, SHARDS, restore, save
from src.jobs.history import put, retry, storage
from src.jobs.search_index import batches, encode

PARTS = 32


def base_path(meta, stamp):
    return "full/v1/" + meta["prefix"].split("/")[-2] + "/" + stamp


def original(bucket, path, hashes):
    def checked(sha):
        data = retry(lambda: bucket.download("objects/" + sha))
        if hashlib.sha256(data).hexdigest() != sha:
            raise ValueError("Bad archive checksum")
        return data

    with path.open("wb") as out, ThreadPoolExecutor(5) as pool:
        for i in range(0, len(hashes), 10):
            for data in pool.map(checked, hashes[i:i+10]):
                out.write(data)


def body_rows(db, path, mapping, count):
    # Read only the compact ID column for the join. Avoid spilling comment bodies.
    db.execute("SET threads=1")
    db.execute("SET memory_limit='3GB'")
    positions = db.execute("""SELECT n FROM
        (SELECT row_number() OVER () pos, upper(comment_id) id FROM read_parquet(?)) AS c
        JOIN read_parquet(?) USING(id) ORDER BY pos""", [str(path), str(mapping)])
    from array import array
    numbers = array("I")
    for batch in batches(positions, 65536):
        numbers.extend(n for n, in batch)
    if len(numbers) != count:
        raise ValueError("Comment map mismatch")
    cursor = db.execute("""SELECT concat_ws(' ', agency_code,title,organization,comment)
        FROM read_parquet(?)""", [str(path)])
    i = 0
    for batch in batches(cursor, 4096):
        for text, in batch:
            yield numbers[i], text.encode()
            i += 1
    if i != count:
        raise ValueError("Body count mismatch")


def read_pack(bucket, hashes, path):
    restore(bucket, path, hashes)
    with path.open("rb") as f, zstd.ZstdDecompressor().stream_reader(f) as stream:
        while header := stream.read(8):
            size, length = struct.unpack("<II", header)
            key = stream.read(size).decode()
            text = stream.read(length)
            if len(text) != length:
                raise ValueError("Truncated attachment")
            yield key, text


def attachment_rows(db, bucket, root, mapping, stamp, shard):
    info = json.loads(bucket.download(f"{ROOT}/{stamp}/{shard}/complete.json"))
    plan = root / "plan.parquet"
    restore(bucket, plan, info["plan"])
    lookup = dict(db.execute("""SELECT DISTINCT p.id, m.n FROM read_parquet(?) p
        JOIN read_parquet(?) m ON upper(p.id)=m.id""", [str(plan), str(mapping)]).fetchall())
    seen = skipped = 0
    for hashes in info["parts"]:
        for key, data in read_pack(bucket, hashes, root / "pack.zst"):
            ident = key.rsplit("/", 1)[1].split("_attachment_")[0]
            seen += 1
            if ident in lookup:
                yield lookup[ident], data
            else:
                skipped += 1
    if seen != info["count"]:
        raise ValueError("Extraction count mismatch")
    print("Verified extractions", seen, "without baseline parent", skipped)


def tokenize(root, rows):
    root.mkdir(exist_ok=True)
    with subprocess.Popen([os.environ["TOKENIZER"], str(root)], stdin=subprocess.PIPE) as process:
        for n, data in rows:
            process.stdin.write(struct.pack("<II", n, len(data)))
            process.stdin.write(data)
        process.stdin.close()
        if process.wait():
            raise RuntimeError("Tokenizer failed")


def split(bucket, stamp, source):
    base = json.loads(bucket.download("search/base.json"))["comments"]
    prefix = base_path(base, stamp) + "/split/" + source
    with TemporaryDirectory() as tmp, duckdb.connect() as db:
        root = Path(tmp)
        mapping = root / "ids.parquet"
        original(bucket, mapping, base["mapping"])
        if source == "body":
            path = root / "body.parquet"
            manifest = json.loads(bucket.download("baseline.json"))
            original(bucket, path, manifest["objects"]["comments.parquet"])
            if not base["prefix"].startswith("search/v1/" + hashlib.sha256(encode(manifest["objects"])).hexdigest()[:16]):
                raise ValueError("Baseline changed")
            rows = body_rows(db, path, mapping, base["count"])
        else:
            rows = attachment_rows(db, bucket, root, mapping, stamp, int(source))
        tokenize(root / "split", rows)
        def checkpoint(i):
            hashes = save(bucket, root / "split" / str(i))
            put(bucket, f"{prefix}/{i}.json", encode(hashes))
            print("Saved partition", i, len(hashes))
            return hashes

        with ThreadPoolExecutor(3) as pool:
            files = list(pool.map(checkpoint, range(PARTS)))
        put(bucket, prefix + ".json", encode(files))
        print("Saved", len(files), "partitions")


if __name__ == "__main__":
    bucket = storage(get_client().client)
    stamp = os.environ["STAMP"]
    if os.environ["SOURCE"] == "status":
        for shard in range(SHARDS):
            names = [item["name"] for item in bucket.list(f"{ROOT}/{stamp}/{shard}")]
            count = sum(name.startswith("batch-") for name in names)
            print("Shard", shard, "completed batches", count, "done", "complete.json" in names)
        meta = json.loads(bucket.download("search/base.json"))["comments"]
        print("Postings ready", [item["name"] for item in bucket.list(base_path(meta, stamp) + "/split")])
    else:
        split(bucket, stamp, os.environ["SOURCE"])
