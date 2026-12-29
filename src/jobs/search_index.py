"""Publish a range-readable index in the private Supabase mirror bucket."""
import gzip
import hashlib
import json
import os
import sys
import re
from array import array
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import duckdb
import requests

from src.db import get_client
from src.jobs.archive import materialize
from src.jobs.history import ARCHIVE, CHUNK, TABLES, put, storage, upload


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


class Pack:
    """Pointers are [part, byte offset, length]. Never split a block across parts."""
    def __init__(self, bucket, prefix):
        self.bucket = bucket
        self.prefix = prefix
        self.part = 0
        self.buf = bytearray()
        self.pool = ThreadPoolExecutor(3)
        self.pending = []

    def flush(self):
        if self.buf:
            if len(self.pending) >= 3:
                self.pending.pop(0).result()
            self.pending.append(self.pool.submit(put, self.bucket, f"{self.prefix}/{self.part}", bytes(self.buf)))
            self.part += 1
            self.buf.clear()

    def add(self, data):
        if len(self.buf) + len(data) > CHUNK:
            self.flush()
        ptr = [self.part, len(self.buf), len(data)]
        self.buf.extend(data)
        return ptr

    def block(self, value):
        return self.add(gzip.compress(encode(value), compresslevel=1, mtime=0))

    def close(self):
        self.flush()
        for task in self.pending:
            task.result()
        self.pool.shutdown()


def directory(pack, entries, size=1024):
    head, block = [], {}
    for key, value in entries:
        block[key] = value
        if len(block) == size:
            head.append([key, pack.block(block)])
            block = {}
    if block:
        head.append([key, pack.block(block)])
    return head


def batches(cursor, size):
    while batch := cursor.fetchmany(size):
        yield batch


def projection(table):
    fields = dict(id=TABLES[table], docketId="docket_id", agencyId="agency_code",
                  title="title", modifyDate="modify_date")
    if table == "dockets":
        fields.update(docketType="docket_type", rin="rin")
    else:
        fields.update(postedDate="posted_date", documentType="document_type")
        if table == "documents":
            fields.update(commentStartDate="comment_start_date", commentEndDate="comment_end_date",
                          subtype="subtype", frDocNum="fr_doc_num", fileUrl="file_url", withdrawn="withdrawn")
        else:
            fields.update(organization="organization", receiveDate="receive_date")
    return fields


def build(db, bucket, table, prefix, source, mapping, *, group_comments=False):
    if sys.byteorder != "little":
        raise RuntimeError("The index requires little-endian uint32 postings")
    fields = projection(table)
    date = "modify_date" if table == "dockets" else "posted_date"
    ident = TABLES[table]
    pack = Pack(bucket, prefix)
    meta = {"prefix": prefix, "fields": list(fields)}
    body = {"comments": "comment", "dockets": "abstract"}.get(table)
    db.execute(f"CREATE OR REPLACE VIEW source AS {source}")
    # Preserve input order for the separate text stream. Only sort compact metadata.
    db.execute("SET threads=1")
    db.execute(f"""CREATE OR REPLACE TABLE ordered AS SELECT *, row_number() OVER () - 1 AS n
        FROM (SELECT {','.join(dict.fromkeys(fields.values()))}, row_number() OVER ()-1 AS src,
        strftime(try_cast({date} AS TIMESTAMPTZ) AT TIME ZONE 'America/New_York','%Y-%m-%d') AS day
        FROM source ORDER BY day DESC NULLS LAST, {ident})""")
    count = db.execute("SELECT count(*) FROM ordered").fetchone()[0]
    print(table, count, "records ordered")
    meta["count"] = count
    db.execute(f"COPY (SELECT upper({ident}) AS id,n::UINTEGER AS n FROM ordered ORDER BY id) TO ? (FORMAT parquet, COMPRESSION zstd)", [str(mapping)])
    ids = db.execute("SELECT * FROM read_parquet(?)", [str(mapping)])
    meta["ids"] = directory(pack, (row for batch in batches(ids, 8192) for row in batch), 4096)
    postings, days, due = {}, {}, {}
    blocks = []
    cursor = db.execute(f"SELECT n,day,src,{','.join(fields.values())} FROM ordered ORDER BY n")
    for batch in batches(cursor, 256):
        rows = []
        for n, day, src, *values in batch:
            row = dict(zip(fields, values))
            if row.get("withdrawn") == "true":
                values = [row[k] if k in ("id", "docketId", "withdrawn") else None for k in fields]
                row = dict(zip(fields, values))
            rows.append(values + ([src] if body else []))
            days[day or ""] = n + 1
            if row.get("commentEndDate"):
                due.setdefault(row["commentEndDate"], []).append(n)
            words = set(re.findall(r"[^\W_]+", " ".join(row.get(k) or "" for k in
                        ("title", "organization", "agencyId", "rin", "frDocNum")).lower()))
            keys = ["w" + w for w in words]
            for tag, field in (("a", "agencyId"), ("d", "docketId"), ("k", "documentType"), ("k", "docketType")):
                if row.get(field):
                    keys.append(tag + row[field].lower())
            for key in keys:
                if key not in postings:
                    postings[key] = array("I")
                postings[key].append(n)
        blocks.append(pack.block(rows))
    meta["rows"] = directory(pack, enumerate(blocks), 512)
    meta["days"] = pack.block(days)
    if due:
        meta["due"] = pack.block(due)
    print(table, len(postings), "search keys")

    def lists():
        for key in sorted(postings):
            hits = postings.pop(key)
            if len(hits) <= 16:
                yield key, hits.tolist()
            else:
                if len(hits) * 32 > count:
                    bits = bytearray((count + 7) // 8)
                    for n in hits:
                        bits[n >> 3] |= 1 << (n & 7)
                    raw = bits
                else:
                    raw = hits.tobytes()
                yield key, {"n": len(hits), "ptr": pack.add(gzip.compress(raw, 1, mtime=0))}
    meta["terms"] = directory(pack, lists())
    if body:
        def texts():
            cursor = db.execute(f"SELECT {body} FROM source")
            seen = 0
            for i, batch in enumerate(batches(cursor, 64)):
                seen += len(batch)
                yield i, pack.block([v[0] for v in batch])
            assert seen == count
        meta["texts"] = directory(pack, texts(), 512)
    if group_comments:
        from src.jobs.comment_groups import group_index
        meta["groups"] = {"prefix": prefix, "ids": group_index(db, pack, """
            SELECT n, docket_id, posted_date, comment
            FROM ordered JOIN (SELECT comment_id, comment FROM source) USING(comment_id)
        """)}
    pack.close()
    print(table, pack.part, "parts uploaded")
    return meta


def main():
    bucket = storage(get_client().client)
    root = Path("research/search")
    root.mkdir(exist_ok=True, parents=True)
    objects = json.loads(bucket.download("baseline.json"))["objects"]
    version = hashlib.sha256(encode(objects)).hexdigest()[:16]
    result = {}
    for table in TABLES:
        prefix = f"search/v1/{version}/{table}"
        existing = {item["name"] for item in bucket.list(prefix, {"search": "meta.json"})}
        if "meta.json" in existing:
            result[table] = json.loads(bucket.download(prefix + "/meta.json"))
            continue
        files = {k: v for k, v in objects.items() if k.startswith(table)}
        materialize(bucket, root, files)
        paths = [str(root / k) for k in files]
        mapping = root / f"{table}.map.parquet"
        with duckdb.connect(str(root / "index.db")) as db:
            db.execute("SET memory_limit='2200MB'")
            meta = build(db, bucket, table, prefix, f"SELECT * FROM read_parquet({paths!r},union_by_name=true)", mapping)
            db.execute("DROP TABLE ordered")
        meta["mapping"] = upload(bucket, mapping)
        # Verify range support before advertising an index.
        key = os.environ["SUPABASE_SECRET_KEY"]
        url = os.environ["SUPABASE_URL"] + f"/storage/v1/object/authenticated/{ARCHIVE}/{prefix}/0"
        r = requests.get(url, headers={"apikey": key, "Authorization": "Bearer " + key, "Range": "bytes=0-7"}, timeout=60)
        if r.status_code != 206 or len(r.content) != 8:
            raise RuntimeError(f"Storage range request failed ({r.status_code})")
        put(bucket, prefix + "/meta.json", encode(meta))
        result[table] = meta
    put(bucket, "search/base.json", encode(result))


if __name__ == "__main__":
    main()
