"""Writes the bottle picture catalog the API loads.

    python pack.py LOG OUT [--pairs PAIRS] [--cuts CUTS]

LOG comes from measure.py. Only bottles that stand somewhere unusual are written, since the web app
knows the usual place (`USUAL_FOOT` in apps/web/lib/cutout.ts). PAIRS comes from pair.py. CUTS is the
folder cut.py filled: every cut it did not doubt is listed, except the codes in CUTS/rejected.txt, and
the pictures to upload are written to OUT's folder under `cutouts/`. See README.md.
"""

import argparse
import json
import shutil
from pathlib import Path
from typing import Any

USUAL_FOOT = 0.968
# Half a percent of the picture is about a pixel on the shelf.
NEAR = 0.005


def lines(path: Path) -> list[Any]:
    found = []
    for line in path.read_text("utf8").splitlines():
        try:
            found.append(json.loads(line))
        except ValueError:
            continue  # Cut short when a run was stopped.
    return found


arguments = argparse.ArgumentParser()
arguments.add_argument("log", type=Path)
arguments.add_argument("out", type=Path)
arguments.add_argument("--pairs", type=Path)
arguments.add_argument("--cuts", type=Path)
options = arguments.parse_args()

measured = dict(lines(options.log))
missing = {record for record, edges in measured.items() if edges is None}
feet = {
    record: edges[3]
    for record, edges in measured.items()
    if edges is not None and abs(edges[3] - USUAL_FOOT) > NEAR
}
shared = [
    {"source": pair["source"], "record": pair["record"], "like": pair["photo"]}
    for pair in (lines(options.pairs) if options.pairs else [])
    if pair["photo"] not in missing
]
stored = []
if options.cuts:
    rejected_list = options.cuts / "rejected.txt"
    rejected = set(rejected_list.read_text("utf8").split()) if rejected_list.exists() else set()
    # The last line for a photo is the one that counts.
    for cut in {(cut["source"], cut["record"]): cut for cut in lines(options.cuts / "cut.jsonl")}.values():
        if cut["doubt"] or cut["code"] in rejected:
            continue
        site = "/".join(cut["image_url"].split("/")[:3]) + "/"
        stored.append(
            {
                "code": cut["code"],
                "source": cut["source"],
                "record": cut["record"],
                "page_url": cut.get("page_url") or site,
                "image_url": cut["image_url"],
            }
        )
        shutil.copytree(options.cuts / cut["code"], options.out.parent / "cutouts" / cut["code"], dirs_exist_ok=True)
catalog = {"feet": feet, "stored": stored, "shared": shared}
options.out.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")), "utf8")
print(
    f"{len(measured)} measured, {len(missing)} without a picture, {len(feet)} standing somewhere unusual, "
    f"{len(shared)} sharing a picture, {len(stored)} stored"
)
