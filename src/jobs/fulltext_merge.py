"""Reduce token partitions into independently range-readable dictionaries."""
import gzip
import json
import os
import shutil
import struct
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory

import zstandard as zstd

from src.db import get_client
from src.jobs.derived import SHARDS, download
from src.jobs.fulltext import base_path
from src.jobs.history import put, retry, storage
from src.jobs.search_index import Pack, directory, encode


def records(pack, stream, count):
    while header := stream.read(12):
        length, body, attachments = struct.unpack("<III", header)
        word = stream.read(length)
        sizes = [(count+7)//8 if n*32 > count else n*4 for n in (body, attachments)]
        data = stream.read(sum(sizes))
        if len(data) != sum(sizes):
            raise IOError("Missing postings")
        if body + attachments <= 12 and max(body, attachments)*32 <= count:
            values = struct.unpack(f"<{body+attachments}I", data)
            ref = list(values[:body]) + [-1-i for i in values[body:]]
        else:
            ref = {"b": body, "a": attachments, "p": pack.add(gzip.compress(data, 1, mtime=0))}
        # UTF-8 byte order matches hex order across Python and JavaScript.
        yield word.hex(), ref


def reduce_files(bucket, prefix, count, paths):
    pack = Pack(bucket, prefix)
    with subprocess.Popen([os.environ["MERGER"], str(count), *paths], stdout=subprocess.PIPE) as process:
        head = directory(pack, records(pack, process.stdout, count), 1024)
        if process.wait():
            raise RuntimeError("Postings merge failed")
    pack.close()
    return head


def merge(bucket, stamp, part):
    base = json.loads(bucket.download("search/base.json"))["comments"]
    root = base_path(base, stamp)
    prefix = root + "/terms/" + str(part)

    def pointers(source):
        return json.loads(retry(lambda: bucket.download(f"{root}/split/{source}.json")))[part]

    with TemporaryDirectory() as tmp, ThreadPoolExecutor(5) as pool:
        groups = list(pool.map(pointers, ["body", *range(SHARDS)]))
        paths = [Path(tmp) / name for name in ("body", "attachments")]
        for path, chunks in zip(paths, (groups[0], [sha for group in groups[1:] for sha in group])):
            # Frames and upload boundaries are independent. Reassemble the
            # entire partition before streaming the concatenated zstd frames.
            compressed = Path(tmp) / "input.zst"
            with compressed.open("wb") as out:
                for offset in range(0, len(chunks), 8):
                    for data in pool.map(lambda sha: download(bucket, sha), chunks[offset:offset+8]):
                        out.write(data)
            with compressed.open("rb") as source, path.open("wb") as out:
                with zstd.ZstdDecompressor().stream_reader(source, read_across_frames=True) as reader:
                    shutil.copyfileobj(reader, out)
        print("Partition", part, "input size", [p.stat().st_size for p in paths])
        head = reduce_files(bucket, "search/" + prefix, base["count"], paths)
        if not head:
            raise RuntimeError("Empty partition")
        put(bucket, "search/" + prefix + ".gz", gzip.compress(encode({"head": head}), 1, mtime=0))
        print("Verified merge", part, len(head))


if __name__ == "__main__":
    merge(storage(get_client().client), os.environ["STAMP"], int(os.environ["PART"]))
