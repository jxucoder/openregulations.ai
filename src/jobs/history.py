"""Seed Supabase with a checked Mirrulations snapshot and archive immutable Parquet files."""
import hashlib
import os
import random
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import unquote_plus

import duckdb
import requests

from src.db import get_client
from src.jobs import mirrulations as m

ARCHIVE = "mirrulations-history"
TABLES = {"dockets": "docket_id", "documents": "document_id", "comments": "comment_id"}
CHUNK = 16 * 1024 * 1024
BASE = "https://data.spicy-regs.dev/"


def storage(client):
    api = client.storage
    if ARCHIVE not in {b.id for b in api.list_buckets()}:
        api.create_bucket(ARCHIVE, options={"public": False})
    if api.get_bucket(ARCHIVE).public:
        raise RuntimeError("Expected a private history bucket")
    return api.from_(ARCHIVE)


def retry(action):
    for attempt in range(6):
        try:
            return action()
        except Exception:
            if attempt == 5:
                raise
            time.sleep(2 ** attempt)


def put(bucket, key, payload):
    # Large uploads can hit a closed pooled connection or a short client write
    # timeout. Open a fresh connection on each retry for private archive parts.
    if len(payload) >= 1024*1024 and os.getenv("ARCHIVE_LARGE_UPLOADS") == "1":
        token = os.environ["SUPABASE_SECRET_KEY"]
        endpoint = os.environ["SUPABASE_URL"].rstrip("/") + "/storage/v1/object/" + ARCHIVE + "/"
        headers = {"apikey": token, "Authorization": "Bearer " + token,
                   "Content-Type": "application/octet-stream", "x-upsert": "true",
                   "Cache-Control": "max-age=0", "Connection": "close"}
        for attempt in range(10):
            try:
                with requests.post(endpoint + key, headers=headers, data=payload,
                                   timeout=(60, 180), allow_redirects=False) as response:
                    if response.status_code in (200, 201):
                        return
                    raise RuntimeError(f"Storage upload returned {response.status_code}")
            except (requests.RequestException, RuntimeError) as error:
                print("Upload retry", attempt+1, type(error).__name__, flush=True)
                if attempt == 9:
                    raise
                time.sleep(min(60, 2**attempt) + random.random())
    retry(lambda: bucket.upload(key, payload, {"content-type": "application/octet-stream",
                                              "upsert": "true", "cache-control": "0"}))


def upload(bucket, path, existing=()):
    def store(data):
        sha = hashlib.sha256(data).hexdigest()
        key = f"objects/{sha}"
        if sha not in existing:
            put(bucket, key, data)
        if hashlib.sha256(retry(lambda: bucket.download(key))).hexdigest() != sha:
            raise ValueError("Stored data verification failed")
        return sha

    chunks = []
    with path.open("rb") as stream, ThreadPoolExecutor(4) as pool:
        while True:
            batch = [part for _ in range(4) if (part := stream.read(CHUNK))]
            if not batch:
                break
            chunks.extend(pool.map(store, batch))
            if len(chunks) % 40 == 0:
                print(f"Verified {len(chunks)} chunks of {path.name}")
    print(f"Verified {path.name}: {len(chunks)} chunks, {path.stat().st_size} bytes")
    return chunks


def snapshot(path):
    with requests.get(BASE + path.name, stream=True, timeout=(20, 180)) as response:
        response.raise_for_status()
        with path.open("wb") as out:
            for part in response.iter_content(1024 * 1024):
                out.write(part)
        if path.stat().st_size != int(response.headers["Content-Length"]):
            raise ValueError("Snapshot download was incomplete")
        return response.headers["Last-Modified"]


def source_row(key, data=None):
    if data is None:
        data = m.get(unquote_plus(key)).json()["data"]
    a = data["attributes"]
    kind = key.split("/")[4]
    if data["id"] != re.sub(r"(\(\d+\))?\.json$", "", unquote_plus(key.split("/")[-1])):
        raise ValueError(f"Unexpected identity for {key}")
    row = dict(agency_code=a.get("agencyId"), title=a.get("title"), modify_date=a.get("modifyDate"),
               docket_id=a.get("docketId"))
    if kind == "docket":
        return dict(row, docket_id=data["id"], abstract=a.get("dkAbstract"),
                    docket_type=a.get("docketType"), rin=a.get("rin"))
    links = data.get("relationships", {}).get("attachments", {}).get("data") or []
    row.update(document_type=a.get("documentType"), posted_date=a.get("postedDate"),
               attachments_json=json.dumps(links) if links else None)
    if kind == "documents":
        return dict(row, document_id=data["id"], subtype=a.get("subtype"),
                    comment_start_date=a.get("commentStartDate"), comment_end_date=a.get("commentEndDate"),
                    withdrawn=a.get("withdrawn"), fr_doc_num=a.get("frDocNum"),
                    reason_withdrawn=a.get("reasonWithdrawn"), file_url=a.get("fileUrl"))
    if str(a.get("withdrawn")).lower() == "true":
        return dict(comment_id=data["id"], docket_id=a.get("docketId"), agency_code=a.get("agencyId"))
    return dict(row, comment_id=data["id"], first_name=a.get("firstName"), last_name=a.get("lastName"),
                comment=a.get("comment"), organization=a.get("organization"), category=a.get("category"),
                receive_date=a.get("receiveDate"))


def missing(db, files, table, path):
    kind = "docket" if table == "dockets" else table
    # Match distinct IDs, not the multiple historical revisions of each S3 object.
    db.execute(f"""CREATE OR REPLACE TEMP TABLE absent AS
        WITH keys AS (
            SELECT regexp_replace(split_part(url_decode(key), '/', 6),
                   '(\\([0-9]+\\))?\\.json$', '') AS id, key, size, last_modified_date
            FROM read_parquet(?) WHERE starts_with(key,'raw-data/')
            AND split_part(key,'/',5)=? AND ends_with(key,'.json')
        )
        SELECT keys.* FROM keys ANTI JOIN read_parquet(?) s ON keys.id=s.{TABLES[table]}
        QUALIFY row_number() OVER (PARTITION BY id ORDER BY last_modified_date DESC, key DESC)=1
        """, [files, kind, str(path)])
    return db.execute("SELECT key,size FROM absent ORDER BY key").fetchall()


def seed_dockets(db, client, paths, comments):
    result = db.execute("""
        WITH counts AS (SELECT docket_id, count(*) n FROM read_parquet(?) GROUP BY docket_id)
        SELECT d.docket_id, d.agency_code, d.title, d.abstract, coalesce(n,0)
        FROM read_parquet(?, union_by_name=true) d LEFT JOIN counts USING(docket_id)
        ORDER BY 1""", [comments, paths])
    total = 0
    while batch := result.fetchmany(500):
        rows = [dict(id=i, title=t or i, agency=a or i.split("-")[0], abstract=description,
                     regulations_url=f"https://www.regulations.gov/docket/{i}", total_comments_at_sync=n)
                for i, a, t, description, n in batch]
        retry(lambda: client.table("dockets").upsert(rows, on_conflict="id", ignore_duplicates=True,
                                                      returning="minimal").execute())
        total += len(batch)
    stored = set(retry(lambda: m.tracked(client)))
    absent = [i for i, in db.execute("select docket_id from read_parquet(?)", [paths]).fetchall()
              if i not in stored]
    if absent:
        raise RuntimeError(f"{len(absent)} dockets missing after insert")
    print(f"Verified {total} historical dockets in Postgres, {len(stored)} total")


def bootstrap():
    client = get_client().client
    bucket = storage(client)
    stamp, _ = m.latest_inventory()
    manifest = {"inventory": stamp, "objects": {}, "dates": {}, "empty": [], "counts": {}}
    with TemporaryDirectory() as temp, duckdb.connect() as db:
        db.execute("SET threads=3; SET memory_limit='4GB'")
        paths = {}
        for table in TABLES:
            path = Path(temp) / f"{table}.parquet"
            manifest["dates"][table] = snapshot(path)
            paths[table] = [str(path)]
            print(f"Downloaded {table} ({path.stat().st_size} bytes)")
        with m.inventory_files(stamp) as files:
            for table in TABLES:
                path = Path(paths[table][0])
                rows = missing(db, files, table, path)
                manifest["empty"].extend(k for k, size in rows if not size)
                keys = [k for k, size in rows if size]
                n = db.execute("SELECT count(*) FROM read_parquet(?)", [str(path)]).fetchone()[0]
                print(f"{table}: {n} bulk rows, {len(keys)} S3 additions, {len(rows)-len(keys)} empty")
                if keys:
                    extras = Path(temp) / f"{table}-supplement.parquet"
                    with ThreadPoolExecutor(12) as pool:
                        records = list(pool.map(source_row, keys))
                    save_rows(db, extras, records)
                    paths[table].append(str(extras))
                manifest["counts"][table] = n + len(keys)
        seed_dockets(db, client, paths["dockets"], paths["comments"])
        existing = set()
        offset = 0
        while True:
            items = retry(lambda: bucket.list("objects", {"limit": 100, "offset": offset}))
            if not items:
                break
            existing.update(item["name"] for item in items)
            offset += len(items)
        print(f"Resuming with {len(existing)} stored chunks")
        for table in TABLES:
            for path in paths[table]:
                manifest["objects"][Path(path).name] = upload(bucket, Path(path), existing)
        put(bucket, "baseline.json", json.dumps(manifest).encode())
        print("Published history", manifest["counts"], "empty S3 objects", len(manifest["empty"]))


def save_rows(db, path, records):
    source = path.with_suffix(".ndjson")
    with source.open("w") as stream:
        for record in records:
            stream.write(json.dumps(record) + "\n")
    # Specify columns so numeric-looking IDs and timestamps stay verbatim.
    columns = {field: "VARCHAR" for record in records for field in record}
    db.execute(f"""COPY (SELECT * FROM read_json(?, columns={columns!r},
        maximum_object_size=67108864)) TO ? (FORMAT parquet, COMPRESSION zstd)""", [str(source), str(path)])


if __name__ == "__main__":
    bootstrap()
