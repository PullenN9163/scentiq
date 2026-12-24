"""Puts cut-out bottles on sheets, named, so a person can look at every one before it is used.

    python sheet.py CUTS OUT [--doubtful]

CUTS is the folder cut.py filled. Each sheet holds 40 bottles, half of each cell light and half dark,
since a bad edge shows on only one of them. Write the code of each bottle to leave out in
CUTS/rejected.txt, one a line. OUT/codes.txt has the code for each number on the sheets.
"""

import argparse
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ACROSS, DOWN, CELL = 8, 5, (230, 330)
LIGHT, DARK = (232, 224, 212), (38, 34, 30)

arguments = argparse.ArgumentParser()
arguments.add_argument("cuts", type=Path)
arguments.add_argument("out", type=Path)
arguments.add_argument("--doubtful", action="store_true")
options = arguments.parse_args()
options.out.mkdir(parents=True, exist_ok=True)

# The last line for a photo is the one that counts.
tried = [json.loads(line) for line in (options.cuts / "cut.jsonl").read_text("utf8").splitlines()]
entries = [entry for entry in {(entry["source"], entry["record"]): entry for entry in tried}.values() if "code" in entry and bool(entry["doubt"]) == options.doubtful]
small = ImageFont.truetype("arial.ttf", 11)
for start in range(0, len(entries), ACROSS * DOWN):
    sheet = Image.new("RGB", (ACROSS * CELL[0], DOWN * CELL[1]), "white")
    draw = ImageDraw.Draw(sheet)
    for place, entry in enumerate(entries[start : start + ACROSS * DOWN]):
        x, y = place % ACROSS * CELL[0], place // ACROSS * CELL[1]
        draw.rectangle((x, y, x + CELL[0] // 2, y + CELL[1] - 32), LIGHT)
        draw.rectangle((x + CELL[0] // 2, y, x + CELL[0] - 2, y + CELL[1] - 32), DARK)
        bottle = Image.open(options.cuts / entry["code"] / "375.webp").convert("RGBA").resize((222, 296))
        sheet.paste(bottle, (x + 4, y), bottle)
        draw.text((x + 3, y + CELL[1] - 30), f"{start + place} {entry['house']}"[:38], "black", small)
        draw.text((x + 3, y + CELL[1] - 17), f"{entry['name']}"[:38] + (f" [{entry['doubt']}]" if entry["doubt"] else ""), "black", small)
    sheet.save(options.out / f"sheet-{start // (ACROSS * DOWN):03}.png")
codes = [f"{number} {entry['code']}\n" for number, entry in enumerate(entries)]
(options.out / "codes.txt").write_text("".join(codes), "utf8")
print(f"{len(entries)} bottles")
