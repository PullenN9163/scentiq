"""Writes the bottle picture catalog the API loads.

    python pack.py LOG OUT --pairs PAIRS --cuts CUTS

LOG comes from measure.py. Only bottles that stand somewhere unusual are written, since the web app
knows the usual place (`USUAL_FOOT` in apps/web/lib/cutout.ts). PAIRS comes from pair.py. CUTS is the
folder cut.py filled: every cut it did not doubt is listed, except the codes in CUTS/rejected.txt, and
the pictures to upload are written to OUT's folder under `cutouts/`. Loading a catalog takes away every
picture it does not name, so both are needed even when only one has changed. See README.md.
"""

import argparse
import json
import shutil
from pathlib import Path

from jsonl import read_lines

USUAL_FOOT = 0.968
# Half a percent of the picture is about a pixel on the shelf.
NEAR = 0.005


arguments = argparse.ArgumentParser()
arguments.add_argument("log", type=Path)
arguments.add_argument("out", type=Path)
arguments.add_argument("--pairs", type=Path, required=True)
arguments.add_argument("--cuts", type=Path, required=True)
options = arguments.parse_args()

measured = dict(read_lines(options.log))
missing = {record for record, edges in measured.items() if edges is None}
feet = {
    record: edges[3]
    for record, edges in measured.items()
    if edges is not None and abs(edges[3] - USUAL_FOOT) > NEAR
}
pairs = read_lines(options.pairs)
# Only a picture that was seen can be promised, and where its bottle stands is known only then.
shared = [
    {"source": pair["source"], "record": pair["record"], "like": pair["photo"]}
    for pair in pairs
    if measured.get(pair["photo"])
]
paired = {(pair["source"], pair["record"]) for pair in shared}
stored = []
rejected_list = options.cuts / "rejected.txt"
rejected = set(rejected_list.read_text("utf8").split()) if rejected_list.exists() else set()
# The last line for a photo is the one that counts.
cuts = {(cut["source"], cut["record"]): cut for cut in read_lines(options.cuts / "cut.jsonl")}
for fragrance, cut in cuts.items():
    # The API refuses a catalog that gives one fragrance two pictures.
    if cut["doubt"] or cut["code"] in rejected or fragrance in paired:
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
    f"{len(shared)} of {len(pairs)} pairs sharing a picture, {len(stored)} stored"
)
