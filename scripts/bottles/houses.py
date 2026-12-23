"""Turns the house bottle renders into the WebP files the web app serves.

    python houses.py PICTURES apps/web/public/bottles

Also takes the two pictures of the Blend Studio's bottle (`blend.mjs`) and makes `blend.webp`, with
clear liquid, and `blend-liquid.webp`, whose opacity says how much liquid each pixel looks through.
Needs numpy and Pillow.
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image

source, target = Path(sys.argv[1]), Path(sys.argv[2])
target.mkdir(parents=True, exist_ok=True)


def picture(path: Path) -> Image.Image:
    return Image.open(path).convert("RGBA").resize((480, 640), Image.LANCZOS)


for path in sorted(source.glob("*.png")):
    if path.stem not in {"blend-clear", "blend-mask"}:
        picture(path).save(target / f"{path.stem}.webp", quality=80, method=6)

if (source / "blend-clear.png").exists():
    clear, masked = picture(source / "blend-clear.png"), picture(source / "blend-mask.png")
    clear.save(target / "blend.webp", quality=84, method=6)
    # The second liquid lets no red through, so the red that is missing is the liquid.
    before, after = (np.asarray(image, float)[..., 0] for image in (clear, masked))
    liquid = np.clip((1 - after / np.maximum(before, 24) - 0.04) / 0.9, 0, 1)
    liquid *= np.asarray(clear, float)[..., 3] / 255
    mask = Image.new("RGBA", clear.size, (0, 0, 0, 0))
    mask.putalpha(Image.fromarray((liquid * 255).round().astype("uint8")))
    mask.save(target / "blend-liquid.webp", quality=70, method=6)
