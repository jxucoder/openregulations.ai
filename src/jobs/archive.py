"""Publish incremental Parquet records and materialize a queryable DuckDB catalog."""
import hashlib
import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb

from src.db import get_client
from src.jobs.history import TABLES, put, save_rows, storage, upload


def publish(client, run, changes):
    if not any(changes.values()):
        return
    bucket = storage(client)
    objects = {}
    with TemporaryDirectory() as temp, duckdb.connect() as db:
        for table, rows in changes.items():
            if rows:
                path = Path(temp) / f"{table}-{run}.parquet"
                save_rows(db, path, rows)
                objects[path.name] = upload(bucket, path)
    put(bucket, f"runs/{run}.json", json.dumps(objects).encode())


def materialize(bucket, root, objects):
    for name, hashes in objects.items():
        if not re.fullmatch(r"(comments|dockets|documents)(?:-supplement|-\d+)?\.parquet", name):
            raise ValueError("Unexpected archive path")
        dest = root / name
        marker = root / (name + ".sha256")
        if dest.exists() and marker.exists() and marker.read_text() == json.dumps(hashes):
            continue
        partial = dest.with_suffix(".partial")
        with partial.open("wb") as out:
            for sha in hashes:
                if not re.fullmatch("[0-9a-f]{64}", sha):
                    raise ValueError("Invalid object hash")
                data = bucket.download("objects/" + sha)
                if hashlib.sha256(data).hexdigest() != sha:
                    raise ValueError("Archive checksum mismatch")
                out.write(data)
        partial.replace(dest)
        marker.write_text(json.dumps(hashes))


def catalog(root, names):
    with duckdb.connect(str(root / "history.duckdb")) as db:
        db.execute("BEGIN")
        for table, ident in TABLES.items():
            base = [str((root / name).resolve()) for name in names
                    if name in (table + ".parquet", table + "-supplement.parquet")]
            deltas = [str((root / name).resolve()) for name in names
                      if re.fullmatch(table + r"-\d+\.parquet", name)]
            sql = f"SELECT * FROM read_parquet({base!r},union_by_name=true)"
            if deltas:
                sql = f"""WITH current_rows AS (
                     SELECT * EXCLUDE(filename) FROM read_parquet({deltas!r},union_by_name=true,filename=true)
                     QUALIFY row_number() OVER (PARTITION BY {ident}
                        ORDER BY regexp_extract(filename, '-([0-9]+)[.]parquet$',1)::BIGINT DESC)=1)
                     {sql} ANTI JOIN current_rows USING ({ident})
                     UNION ALL BY NAME SELECT * FROM current_rows"""
            db.execute(f"CREATE OR REPLACE VIEW {table} AS {sql}")
            print(table, db.execute(f"SELECT count(*) FROM {table}").fetchone()[0])
        db.execute("COMMIT")


def refresh():
    client = get_client().client
    bucket = storage(client)
    root = Path("research/archive")
    root.mkdir(exist_ok=True, parents=True)
    objects = json.loads(bucket.download("baseline.json"))["objects"]
    offset = 0
    while True:
        runs = bucket.list("runs", {"offset": offset, "limit": 100})
        if not runs:
            break
        offset += len(runs)
        for item in runs:
            name = item["name"]
            if not re.fullmatch(r"\d+\.json", name):
                continue
            objects.update(json.loads(bucket.download("runs/" + name)))
    materialize(bucket, root, objects)
    catalog(root, objects)


if __name__ == "__main__":
    refresh()
