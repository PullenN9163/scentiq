"""Turns the PNG renders into the WebP files the public page serves.

    python export.py <render folder> <repo>/apps/web/public/landing

Needs numpy and Pillow. Also mixes the hero's still images, using the same
maths as the shader in features/landing/shelf-scene.tsx, so the page looks
the same before and after WebGL starts.
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image

source, target = Path(sys.argv[1]), Path(sys.argv[2])
target.mkdir(parents=True, exist_ok=True)


def save(image: Image.Image, name: str, quality: int, width: int | None = None) -> None:
    image = image.convert("RGB")
    if width and image.width != width:
        image = image.resize((width, round(image.height * width / image.width)), Image.LANCZOS)
    image.save(target / name, quality=quality, method=6)


for path in source.glob("set-*.png"):
    save(Image.open(path), f"{path.stem}-600.webp", 80, 600)
    save(Image.open(path), f"{path.stem}-1200.webp", 82, 1200)

# Every pack shot is cropped alike, so tall and short bottles keep their relative size.
for path in source.glob("pack-*.png"):
    image = Image.open(path)
    scale = image.width / 600
    save(image.crop(tuple(round(edge * scale) for edge in (82, 92, 517, 672))), f"{path.stem}.webp", 86)

for path in source.glob("auth-*.png"):
    save(Image.open(path), f"{path.stem}.webp", 84)

for path in source.glob("screen-*.png"):
    save(Image.open(path), f"{path.stem}.webp", 86)

if (source / "scentinel-orb.png").exists():
    orb = Image.open(source / "scentinel-orb.png").convert("RGB")
    save(orb, "scentinel.webp", 82)
    # The sphere cut out of its photograph, for the assistant itself: centre and radius in pixels.
    x, y, radius = 571, 437, 247
    sphere = orb.crop((x - radius, y - radius, x + radius, y + radius))
    grid = np.hypot(*np.mgrid[-1 : 1 : radius * 2j, -1 : 1 : radius * 2j])
    edge = np.clip((0.985 - grid) * radius / 2, 0, 1)
    sphere.putalpha(Image.fromarray((edge * 255).astype("uint8")))
    for name, size in (("scentinel-orb", 512), ("scentinel-mark", 64)):
        sphere.resize((size, size), Image.LANCZOS).save(target / f"{name}.webp", quality=88, method=6)

# Soft light on plaster compresses well, and sits behind text, so it is kept small.
for path in source.glob("room-*.png"):
    save(Image.open(path), f"{path.stem}.webp", 72, 1920)
    save(Image.open(path), f"{path.stem}-960.webp", 70, 960)

# The shelf the member's own bottles stand on, cut out so any wall can be behind it. Its mirror
# image follows it, so it repeats without a seam.
for path in source.glob("ledge-*.png"):
    ledge = Image.open(path).convert("RGBA")
    ledge = ledge.crop(ledge.getbbox())
    strip = Image.new("RGBA", (ledge.width * 2, ledge.height))
    strip.paste(ledge, (0, 0))
    strip.paste(ledge.transpose(Image.FLIP_LEFT_RIGHT), (ledge.width, 0))
    strip.save(target / f"{path.stem}.webp", quality=74, method=6)

STILLS = {
    "hero": {"still": [0.05, 1, 0.25, 0, 0], "lit": [0.8, 0.9, 0.8, 0.9, 0.8]},
    "hero-phone": {"still": [0, 0.3, 1, 0.25, 0], "lit": [0.8, 0.9, 0.8, 0.9, 0.8]},
}
for scene, mixes in STILLS.items():
    paths = [source / f"{scene}-{index}.png" for index in range(6)]
    if not all(path.exists() for path in paths):
        continue
    for index, path in enumerate(paths):
        save(Image.open(path), f"{scene}-{index}.webp", 84)
    room, *lights = [(np.asarray(Image.open(path).convert("RGB"), float) / 255) ** 2.2 for path in paths]
    for name, weights in mixes.items():
        light = room * 1.15 + sum(photo * weight for photo, weight in zip(lights, weights, strict=True))
        color = (1 - np.exp(-light * 1.25)) ** (1 / 2.2)
        color += (np.random.default_rng(1).random(color.shape[:2])[..., None] - 0.5) / 110
        save(Image.fromarray((np.clip(color, 0, 1) * 255).round().astype("uint8")), f"{scene}-{name}.webp", 82)
