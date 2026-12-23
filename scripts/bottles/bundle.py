"""Packs matched bottles for the app: the catalog file, and the pictures under their storage names.

    python bundle.py MESHES PICTURES LINKS OUT

LINKS is a JSON object from "House: Fragrance" to the catalog `records` sold in that bottle and
the `sources` its shape was taken from. Writes OUT/bottles.json and OUT/bottles/<code>/*.webp.
Needs Pillow. See README.md.
"""

import hashlib
import json
import sys
from pathlib import Path

from PIL import Image

# Raise this when render.py changes how every bottle looks, so members see the new pictures.
LOOK = 1
WIDTHS = (240, 480, 600)

meshes, pictures, links_file, out = map(Path, sys.argv[1:5])
links = json.loads(links_file.read_text("utf8"))
catalog = []
missing = []
for path in sorted(meshes.glob("*.json")):
    bottle = json.loads(path.read_text("utf8"))
    picture = pictures / f"{path.stem}.png"
    link = links.get(bottle["name"], {"records": [], "sources": []})
    if not picture.exists() or not link["records"]:
        missing.append(path.stem)
        continue
    spec = bottle["spec"]
    digest = hashlib.sha256(json.dumps([LOOK, spec], sort_keys=True).encode()).hexdigest()[:8]
    code = f"{path.stem[:80].rstrip('-')}-{digest}"
    size = []
    for axis in range(3):
        values = [value for piece in bottle["pieces"] for value in piece["mesh"]["positions"][axis::3]]
        size.append(round(max(values) - min(values), 1))
    catalog.append(
        {
            "code": code,
            "name": bottle["name"],
            "spec": spec,
            "width_mm": size[0],
            "height_mm": size[1],
            "depth_mm": size[2],
            "confidence": link.get("confidence", "estimated"),
            "source_urls": link["sources"],
            "records": link["records"],
        }
    )
    target = out / "bottles" / code
    target.mkdir(parents=True, exist_ok=True)
    still = Image.open(picture).convert("RGBA")
    for width in WIDTHS:
        still.resize((width, round(still.height * width / still.width)), Image.LANCZOS).save(target / f"{width}.webp", quality=84, method=6)
    for kind, name in bottle["art"].items():
        if name:
            art = Image.open(meshes / name).convert("RGBA" if kind == "ink" else "RGB")
            art.thumbnail((1400, 1400), Image.LANCZOS)
            art.save(target / f"{kind}.webp", quality=88, method=6)
out.mkdir(parents=True, exist_ok=True)
(out / "bottles.json").write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")), "utf8")
print(f"{len(catalog)} bottles packed; {len(missing)} left out: {', '.join(missing)}")
