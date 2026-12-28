"""Incremental Mirrulations S3 -> Supabase sync. No Regulations.gov credentials."""

import hashlib
import re
import threading
from contextlib import contextmanager
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import quote, unquote_plus
from xml.etree import ElementTree

import duckdb
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

from src.db import get_client

BUCKET = "https://mirrulations.s3.amazonaws.com/"
ROOT = "inventory/mirrulations/daily-listing/"
JOB = "mirrulations:"
UTC = timezone.utc
LOCAL = threading.local()


def get(key="", **kwargs):
    if not hasattr(LOCAL, "session"):
        LOCAL.session = requests.Session()
        retry = Retry(total=5, backoff_factor=1, status_forcelist=[429, 500, 502, 503, 504])
        LOCAL.session.mount("https://", HTTPAdapter(max_retries=retry))
    response = LOCAL.session.get(BUCKET + quote(key), timeout=(10, 90), **kwargs)
    response.raise_for_status()
    return response


def listing(prefix, folders=False):
    params = {"list-type": "2", "prefix": prefix}
    if folders:
        params["delimiter"] = "/"
    while True:
        page = ElementTree.fromstring(get(params=params).content)
        if folders:
            for item in page.findall("{*}CommonPrefixes"):
                yield item.findtext("{*}Prefix")
        else:
            for item in page.findall("{*}Contents"):
                yield item.findtext("{*}Key"), datetime.fromisoformat(item.findtext("{*}LastModified"))
        if page.findtext("{*}IsTruncated") != "true":
            return
        params["continuation-token"] = page.findtext("{*}NextContinuationToken")
        if not params["continuation-token"]:
            raise RuntimeError("Missing S3 page token")


def latest_inventory():
    stamps = sorted(p[len(ROOT):-1] for p in listing(ROOT, True)
                    if re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}-\d{2}Z", p[len(ROOT):-1]))
    stamp = stamps[-1]
    date = datetime.strptime(stamp, "%Y-%m-%dT%H-%MZ").replace(tzinfo=UTC)
    if datetime.now(UTC) - date > timedelta(days=3):
        raise RuntimeError("Mirrulations inventory is stale")
    return stamp, date


@contextmanager
def inventory_files(stamp):
    """Read only verified inventory partitions, then free the runner's disk."""
    parts = get(ROOT + stamp + "/manifest.json").json()["files"]
    with TemporaryDirectory() as temp:
        def download(part):
            path = Path(temp) / Path(part["key"]).name
            digest = hashlib.md5(usedforsecurity=False)
            with get(part["key"], stream=True) as response, path.open("wb") as out:
                for chunk in response.iter_content(1024 * 1024):
                    digest.update(chunk)
                    out.write(chunk)
            if digest.hexdigest() != part["MD5checksum"]:
                raise ValueError("Incomplete S3 inventory partition")
            return str(path)

        with ThreadPoolExecutor(5) as pool:
            files = list(pool.map(download, parts))
        yield files


def discover(stamp, since, changes=None):
    with inventory_files(stamp) as files:
        if changes is not None:
            from src.jobs.history import source_row
            with duckdb.connect() as db, ThreadPoolExecutor(10) as pool:
                documents = db.execute("""
                    SELECT key FROM read_parquet(?) WHERE last_modified_date >= ?
                    AND starts_with(key, 'raw-data/') AND ends_with(key, '.json')
                    AND split_part(key,'/',5)='documents' AND size>0
                    QUALIFY row_number() OVER (PARTITION BY regexp_replace(url_decode(split_part(key,'/',6)),
                        '(\\([0-9]+\\))?\\.json$', '') ORDER BY last_modified_date DESC, key DESC)=1
                    """, [files, since]).fetchall()
                changes["documents"].extend(pool.map(source_row, (key for key, in documents)))
        return inventory_dockets(files, since)


def inventory_dockets(files, since):
    with duckdb.connect() as db:
        rows = db.execute("""
            SELECT DISTINCT split_part(key, '/', 2), split_part(key, '/', 3)
            FROM read_parquet(?)
            WHERE last_modified_date >= ? AND starts_with(key, 'raw-data/')
              AND split_part(key, '/', 5) IN ('comments', 'docket')
              AND ends_with(key, '.json')
        """, [files, since]).fetchall()
    return {unquote_plus(docket): unquote_plus(agency) for agency, docket in rows}


def versions(prefix):
    # Mirrulations keeps successive snapshots as ID.json, ID(1).json, ...
    latest = {}
    for key, modified in listing(prefix):
        match = re.fullmatch(r"(.+?)(?:\((\d+)\))?\.json", key[len(prefix):])
        if match:
            ident, revision = match.groups()
            candidate = (modified, int(revision or 0), key)
            if ident not in latest or candidate > latest[ident]:
                latest[ident] = candidate
    return latest


def comment_row(item, archive=False):
    ident, docket, key = item
    data = get(key).json()["data"]
    a = data["attributes"]
    if data["id"] != ident or a.get("docketId") != docket:
        raise ValueError(f"Unexpected S3 comment identity: {key}")
    if str(a.get("withdrawn")).lower() == "true":
        a = {}
    attachments = data.get("relationships", {}).get("attachments", {}).get("data") or []
    count = len(attachments) if a else 0
    # Explicit source columns only. Leave local classification and analysis untouched.
    row = dict(id=ident, docket_id=docket, title=a.get("title"), text=a.get("comment"),
                author=" ".join(filter(None, [a.get("firstName"), a.get("lastName")])) or None,
                organization=a.get("organization"), city=a.get("city"),
                state=a.get("stateProvinceRegion"), country=a.get("country"),
                posted_date=a.get("postedDate"), received_date=a.get("receiveDate"),
                has_attachments=bool(count), attachment_count=count,
                fetched_at=datetime.now(UTC).isoformat())
    if archive:
        from src.jobs.history import source_row
        return row, source_row(key, data)
    return row


def sync_one(client, pool, agency, docket, since, started, existing, archive=None):
    prefix = f"raw-data/{agency}/{docket}/text-{docket}/"
    meta = versions(prefix + "docket/").get(docket)
    comments = versions(prefix + "comments/")
    changes = [(ident, docket, key) for ident, (date, _, key) in comments.items() if date >= since]
    if existing and not changes and (not meta or meta[0] < since):
        return 0
    if meta:
        data = get(meta[2]).json()["data"]
        if data["id"] != docket:
            raise ValueError(f"Unexpected S3 docket identity: {docket}")
        if archive is not None:
            from src.jobs.history import source_row
            archive["dockets"].append(source_row(meta[2], data))
        a = data["attributes"]
        client.table("dockets").upsert(dict(
            id=docket, title=a.get("title") or docket, agency=agency,
            abstract=a.get("dkAbstract"),
            regulations_url=f"https://www.regulations.gov/docket/{docket}",
        )).execute()
    elif not existing:
        client.table("dockets").upsert(dict(id=docket, agency=agency, title=docket),
                                       ignore_duplicates=True).execute()
    for i in range(0, len(changes), 100):
        batch = changes[i:i + 100]
        if archive is not None:
            pairs = list(pool.map(lambda item: comment_row(item, True), batch))
            rows = [row for row, _ in pairs]
            archive["comments"].extend(record for _, record in pairs)
        else:
            rows = list(pool.map(comment_row, batch))
        client.table("comments").upsert(rows, on_conflict="id", returning="minimal").execute()
    client.table("dockets").update(dict(last_synced_at=started.isoformat(),
                                        total_comments_at_sync=len(comments))).eq("id", docket).execute()
    print(f"{docket}: upserted {len(changes)} of {len(comments)} mirror comments")
    return len(changes)


def tracked(client, live=False):
    result = {}
    while True:
        query = client.table("dockets").select("id,agency").order("id")
        if live:
            query = query.not_.is_("last_synced_at", "null")
        if result:
            query = query.gt("id", cursor)
        rows = query.limit(1000).execute().data
        if not rows:
            return result
        cursor = rows[-1]["id"]
        result.update({r["id"]: r["agency"] for r in rows})


def main():
    from src.jobs.archive import publish
    db = get_client()
    client = db.client
    started = datetime.now(UTC)
    stamp, snapshot = latest_inventory()
    previous = client.table("sync_log").select("job_type,started_at").like(
        "job_type", JOB + "%").eq("status", "completed").order(
        "id", desc=True).limit(1).execute().data
    # Store the last processed inventory identifier on the successful run itself.
    # A partial run never advances either the discovery or live listing cutoff.
    last = previous[0]["job_type"][len(JOB):] if previous else None
    since = snapshot - timedelta(days=1)
    live_since = since
    if last:
        if stamp < last:
            raise RuntimeError("Inventory went backwards")
        since = datetime.strptime(last, "%Y-%m-%dT%H-%MZ").replace(tzinfo=UTC) - timedelta(days=1)
        live_since = datetime.fromisoformat(previous[0]["started_at"]) - timedelta(minutes=5)
    log = db.log_sync_start(JOB + stamp)
    try:
        known = tracked(client, live=True)
        archive = {"comments": [], "documents": [], "dockets": []}
        # The earlier job wrote only to Postgres. Replay the first inventory into Storage.
        archived = client.table("sync_log").select("id").like("job_type", "mirror-archive:%").eq(
            "status", "completed").limit(1).execute().data
        if not archived:
            live_since = since
        discovered = discover(stamp, since, archive) if last != stamp or not archived else {}
        targets = known | discovered
        print(f"Inventory {stamp}, tracked {len(known)}, new {len(targets)-len(known)}")
        count = 0
        with ThreadPoolExecutor(12) as pool:
            for docket, agency in sorted(targets.items()):
                cutoff = since if docket in discovered and docket not in known else live_since
                count += sync_one(client, pool, agency, docket, cutoff, started, docket in known, archive)
        publish(client, log, archive)
        if not archived:
            db.log_sync_complete(db.log_sync_start("mirror-archive:" + stamp))
        db.log_sync_complete(log, records_fetched=count)
        print(f"Synced {len(targets)} dockets, {count} comment upserts")
    except Exception as exc:
        db.log_sync_error(log, type(exc).__name__)
        raise


if __name__ == "__main__":
    main()
