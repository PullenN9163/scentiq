"""Writes the bottle picture catalog the API loads.

    python pack.py LOG OUT [--stored STORED_JSON]

LOG comes from measure.py. Only bottles that stand somewhere unusual are written, since the web app
knows the usual place (`USUAL_FOOT` in apps/web/lib/cutout.ts). STORED_JSON lists the pictures
ScentIQ cut out itself. See README.md.
"""

import argparse
import json
from pathlib import Path

USUAL_FOOT = 0.968
# Half a percent of the picture is about a pixel on the shelf.
NEAR = 0.005

arguments = argparse.ArgumentParser()
arguments.add_argument("log", type=Path)
arguments.add_argument("out", type=Path)
arguments.add_argument("--stored", type=Path)
options = arguments.parse_args()

feet, measured, missing = {}, 0, 0
for line in options.log.read_text("utf8").splitlines():
    try:
        record, edges = json.loads(line)
    except ValueError:
        continue  # A line cut short when a run was stopped.
    measured += 1
    if edges is None:
        missing += 1
    elif abs(edges[3] - USUAL_FOOT) > NEAR:
        feet[record] = edges[3]
stored = json.loads(options.stored.read_text("utf8")) if options.stored else []
options.out.write_text(json.dumps({"feet": feet, "stored": stored}, ensure_ascii=False, separators=(",", ":")), "utf8")
print(f"{measured} measured, {missing} without a picture, {len(feet)} standing somewhere unusual, {len(stored)} stored")
