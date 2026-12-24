"""Finds how far down its picture each catalog bottle stands, so every one can meet the shelf.

    python measure.py CATALOG_ZIP LOG [--pairs PAIRS] [--limit N] [--rate 10]

The catalog's cut-out pictures share one 3:4 frame, but a wide bottle floats in the middle of it.
This reads the small picture of each record once, best known first, and adds one JSON line to LOG:
the record, then the bottle's left, top, right and bottom edges as shares of the frame, or null
when there is no picture. PAIRS, from pair.py, can name a few records that are not in the catalog
file; those come first. Run it again to carry on from where it stopped. It gives up as soon as
the site turns it away. Needs Pillow. See README.md.
"""

import argparse
import csv
import io
import json
import sys
import threading
import time
import urllib.error
import urllib.request
import zipfile
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from pathlib import Path

from jsonl import read_lines
from PIL import Image

PICTURE = "https://fimgs.net/mdimg/perfume-thumbs/dark-375x500.{}.avif"
REFUSED = {401, 403, 429}
# Softer than this is glow or shadow around the glass, not the bottle.
SOLID = 40


class Refused(Exception):
    pass


def records(archive: Path) -> list[str]:
    """Every record number, most voted for first."""
    csv.field_size_limit(2**31 - 1)
    with zipfile.ZipFile(archive) as files:
        name = next(name for name in files.namelist() if name.endswith("perfumes.csv"))
        with files.open(name) as raw:
            rows = csv.DictReader(io.TextIOWrapper(raw, encoding="utf8"))
            votes = {row["id"]: float(row["vote_count"] or 0) for row in rows}
    return sorted(votes, key=lambda record: -votes[record])


def edges(record: str) -> list[float] | None:
    request = urllib.request.Request(PICTURE.format(record), headers={"User-Agent": "Mozilla/5.0"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=30) as answer:
                picture = Image.open(io.BytesIO(answer.read()))
                picture.load()
            break
        except urllib.error.HTTPError as error:
            if error.code in REFUSED:
                raise Refused(f"{error.code} for {record}") from error
            if error.code in (404, 410):
                return None
            problem: Exception = error
        except OSError as error:
            problem = error
        time.sleep(2 * (attempt + 1))
    else:
        raise problem
    alpha = picture.convert("RGBA").getchannel("A").point(lambda value: 255 * (value > SOLID))
    if (box := alpha.getbbox()) is None:
        return None
    wide, tall = picture.size
    return [round(box[0] / wide, 4), round(box[1] / tall, 4), round(box[2] / wide, 4), round(box[3] / tall, 4)]


def main() -> int:
    arguments = argparse.ArgumentParser()
    arguments.add_argument("archive", type=Path)
    arguments.add_argument("log", type=Path)
    arguments.add_argument("--pairs", type=Path)
    arguments.add_argument("--limit", type=int)
    arguments.add_argument("--rate", type=float, default=10, help="pictures a second, at most")
    options = arguments.parse_args()

    done = set()
    if options.log.exists():
        done = {record for record, _ in read_lines(options.log)}
    paired = [pair["photo"] for pair in read_lines(options.pairs)] if options.pairs else []
    wanted = dict.fromkeys([*paired, *records(options.archive)])
    todo = [record for record in wanted if record not in done][: options.limit]
    print(f"{len(done)} measured before, {len(todo)} to go", flush=True)

    failures, finished, started = 0, 0, time.monotonic()
    stop = threading.Event()
    with options.log.open("a", encoding="utf8") as log, ThreadPoolExecutor(12) as pool:
        log.write("\n")
        waiting = {}
        queue = iter(todo)
        while not stop.is_set():
            record = next(queue, None)
            if record is not None:
                waiting[pool.submit(edges, record)] = record
                time.sleep(1 / options.rate)
            elif not waiting:
                break
            ready, _ = wait(waiting, timeout=None if record is None or len(waiting) > 40 else 0, return_when=FIRST_COMPLETED)
            for future in ready:
                record = waiting.pop(future)
                try:
                    log.write(json.dumps([record, future.result()]) + "\n")
                    failures = 0
                except Refused as refusal:
                    print(f"Turned away: {refusal}. Stopping.", flush=True)
                    stop.set()
                except Exception as error:  # Left out of the log, so the next run tries again.
                    failures += 1
                    print(f"{record}: {error!r}", flush=True)
                    if failures > 20:
                        print("Too many failures in a row. Stopping.", flush=True)
                        stop.set()
                finished += 1
                if finished % 2000 == 0:
                    log.flush()
                    print(f"{finished} in {time.monotonic() - started:.0f}s", flush=True)
        for future in waiting:
            future.cancel()
    print(f"Finished {finished} of {len(todo)}", flush=True)
    return int(stop.is_set())


if __name__ == "__main__":
    sys.exit(main())
