"""Turns the house bottle renders into the WebP files the web app serves.

    python houses.py PICTURES apps/web/public/bottles

Needs Pillow.
"""

import sys
from pathlib import Path

from PIL import Image

source, target = Path(sys.argv[1]), Path(sys.argv[2])
target.mkdir(parents=True, exist_ok=True)
for path in sorted(source.glob("*.png")):
    image = Image.open(path).convert("RGBA").resize((480, 640), Image.LANCZOS)
    image.save(target / f"{path.stem}.webp", quality=80, method=6)
