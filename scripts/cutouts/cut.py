"""Cuts bottles out of photos and stands each one in the frame the app expects.

    python cut.py PHOTOS OUT [--model MODEL] [--limit N]

PHOTOS has one JSON line for each photo: source, record, name, house and image_url. A fragrance may
have several photos, best first; the next is tried only when a cut is doubtful or rejected. OUT gets
<code>/750.webp and 375.webp, the photos themselves, and cut.jsonl with one line for each photo tried.
Run it again to carry on. A cut the numbers call doubtful is logged with the reason and left out of the
catalog; look at all of them with sheet.py.

When a photo shows two bottles, or a box beside the bottle, add a line to OUT/windows.txt with the cut's
code and where to look, as shares of the photo's width ("some-code 0 0.48"), and run it again. That cut
is made afresh from that part alone, under a new code. Someone has looked at it, so parts that do not
touch are accepted.

A photo that could not be fetched is not logged, so the next run tries it again. A shop that turns the
script away is left alone for the rest of the run.

A photo on plain white is traced in from its edges, which keeps clear glass whole. Any other needs
MODEL, which is BiRefNet in ONNX form (MIT licence). Needs numpy, scipy and Pillow, and onnxruntime
for MODEL. See README.md.
"""

import argparse
import hashlib
import http.client
import io
import json
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

import numpy
from jsonl import read_lines
from PIL import Image
from scipy import ndimage

FRAME = (750, 1000)
FOOT = 0.968
# The most of the frame a bottle may fill, as the catalog's own cut-outs do.
WIDEST, TALLEST = 0.94, 0.94
# A photo stretched further than this looks soft beside the others.
STRETCH = 1.6
SEEN = 1024
MEAN, SPREAD = (0.485, 0.456, 0.406), (0.229, 0.224, 0.225)
SOLID = 128
# Lighter than this is the white behind the bottle, or the fringe that compression leaves around it.
WHITE, FRINGE = 249, 222
FRINGE_WIDTH = 4
# A pixel this much lighter than the bottle just inside it is fringe too, whatever its shade.
FRINGE_STEP = 60
# The deepest shadow under a base, as a share of the bottle's height.
SHADOW = 0.03
NOT_ON_WHITE = "not on white"


class NotFetched(Exception):
    """Trouble that may have passed by the next run."""


class Refused(Exception):
    pass


def code_for(entry: dict[str, Any], picture: bytes, window: list[float] | None = None) -> str:
    """Readable, and new whenever the picture is, since browsers keep each one for a year."""
    name = f"{entry['house']} {entry['name']}"
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    words = re.sub(r"[^a-z0-9]+", "-", plain).strip("-")[:60].strip("-") or "bottle"
    seen = f"{entry['source']}:{entry['record']}:".encode() + picture + (str(window).encode() if window else b"")
    return f"{words}-{hashlib.sha256(seen).hexdigest()[:10]}"


def fetch(url: str) -> bytes:
    if url.startswith("https://static.luckyscent.com/"):
        url = url.split("?")[0] + "?width=1600"
    # Some addresses hold spaces or accents as they are.
    url = urllib.parse.quote(url, safe="%/:=&?~#+!$,;'@()*[]")
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(request, timeout=30) as answer:
        return answer.read(20_000_000)


def matte(model: Any, photo: Image.Image) -> numpy.ndarray:
    small = numpy.asarray(photo.resize((SEEN, SEEN), Image.Resampling.LANCZOS), "float32") / 255
    small = ((small - numpy.array(MEAN, "float32")) / numpy.array(SPREAD, "float32")).transpose(2, 0, 1)
    out = model.run(None, {model.get_inputs()[0].name: small[None]})[-1][0, 0]
    if out.min() < 0 or out.max() > 1:
        out = 1 / (1 + numpy.exp(-out))
    alpha = Image.fromarray((out * 255).astype("uint8")).resize(photo.size, Image.Resampling.LANCZOS)
    return numpy.clip((numpy.asarray(alpha, "float32") / 255 - 0.06) / 0.88, 0, 1)


def without_shadow(photo: Image.Image, solid: numpy.ndarray) -> numpy.ndarray:
    """The outline without the pale, colorless strip of shadow that it stands on."""
    pixels = numpy.asarray(photo).astype("int16")
    pale = (pixels.min(2) > 150) & (pixels.max(2) - pixels.min(2) < 14)
    rows = numpy.flatnonzero(solid.any(1))
    if not rows.size:
        return solid
    deep = max(3, round((rows[-1] - rows[0]) * SHADOW))
    height, columns = solid.shape[0], numpy.flatnonzero(solid.any(0))
    feet = {column: height - 1 - int(numpy.argmax(solid[::-1, column])) for column in columns}
    base = rows[-1]
    trims = numpy.full(solid.shape[1], numpy.nan)
    for column, foot in feet.items():
        if foot < base - deep * 2:
            continue  # A shoulder or a cap, not the base.
        strip = pale[max(0, foot - deep) : foot + 1, column][::-1]
        if not strip.all():
            trims[column] = int(numpy.argmin(strip))
        elif solid[:, column].sum() <= deep + 1:
            trims[column] = deep + 1  # Nothing but shadow, out beside the bottle.
    known = numpy.flatnonzero(~numpy.isnan(trims))
    if not known.size:
        return solid
    # Clear glass can be pale all the way up, so there the shadow is as deep as beside it.
    filled = ndimage.median_filter(numpy.interp(numpy.arange(trims.size), known, trims[known]), 9)
    cut = solid.copy()
    for column, foot in feet.items():
        if foot >= base - deep * 2 and (trim := round(max(filled[column], 0))):
            cut[foot - trim + 1 : foot + 1, column] = False
    return cut


def trace(photo: Image.Image) -> numpy.ndarray | None:
    """The outline of whatever stands on plain white, or None when the background is not white."""
    lightness = numpy.asarray(photo).min(2)
    border = numpy.concatenate([lightness[:3].ravel(), lightness[-3:].ravel(), lightness[:, :3].ravel(), lightness[:, -3:].ravel()])  # fmt: skip
    if (border >= WHITE).mean() < 0.97:
        return None
    # Bridge pinholes in a glass edge, so the white behind it does not leak in.
    drawn = ndimage.binary_closing(numpy.pad(lightness < WHITE, 6), iterations=2)
    solid = ndimage.binary_fill_holes(drawn)[6:-6, 6:-6]
    solid = ndimage.binary_opening(solid, iterations=1)
    solid = without_shadow(photo, solid)
    for _ in range(FRINGE_WIDTH):
        edge = solid & ~ndimage.binary_erosion(solid, border_value=1)
        inside = ndimage.minimum_filter(numpy.where(solid, lightness, 255), 7).astype("int16")
        solid = solid & ~(edge & ((lightness > FRINGE) | (lightness - inside > FRINGE_STEP) & (lightness > 130)))
    solid = ndimage.binary_opening(solid, iterations=2)
    # Compression leaves the line ragged by a pixel or so.
    solid = ndimage.gaussian_filter(solid.astype("float32"), 1.6) > 0.5
    parts, count = ndimage.label(solid)
    if count > 1:
        sizes = ndimage.sum_labels(solid, parts, range(1, count + 1))
        solid = numpy.isin(parts, 1 + numpy.flatnonzero(sizes > sizes.max() * 0.01))
    # Half a pixel in, then softened, so no white is left on the line.
    return numpy.clip(ndimage.gaussian_filter(solid.astype("float32"), 0.8) * 1.5 - 0.4, 0, 1)


def within(photo: Image.Image, window: list[float]) -> Image.Image:
    """The photo with everything outside this part of its width painted white."""
    left, right = (round(share * photo.width) for share in window)
    alone = Image.new("RGB", photo.size, "white")
    alone.paste(photo.crop((left, 0, right, photo.height)), (left, 0))
    return alone


def lift(photo: Image.Image, alpha: numpy.ndarray) -> Image.Image:
    """The bottle without the background's color left in its soft edges."""
    pixels = numpy.asarray(photo, "float32")
    behind = numpy.median(numpy.concatenate([pixels[:4].reshape(-1, 3), pixels[:, :4].reshape(-1, 3), pixels[:, -4:].reshape(-1, 3)]), axis=0)  # fmt: skip
    share = numpy.maximum(alpha, 0.1)[..., None]
    clean = numpy.clip((pixels - (1 - share) * behind) / share, 0, 255)
    return Image.fromarray(numpy.dstack([clean, alpha * 255]).round().astype("uint8"), "RGBA")


def doubt(photo: Image.Image, alpha: numpy.ndarray, seen: bool = False) -> str | None:
    """Why this cut should not be trusted, or None."""
    solid = alpha > 0.5
    if not solid.any():
        return "nothing found"
    parts, count = ndimage.label(solid)
    sizes = numpy.sort(ndimage.sum_labels(solid, parts, range(1, count + 1)))
    if not seen and count > 1 and sizes[-2] > sizes[-1] * 0.05:
        return "more than one thing"
    rows, columns = numpy.flatnonzero(solid.any(1)), numpy.flatnonzero(solid.any(0))
    top, bottom, left, right = rows[0], rows[-1], columns[0], columns[-1]
    tall, wide = bottom - top + 1, right - left + 1
    if tall < 300:
        return "too small"
    if min(top, left) < 2 or bottom > photo.height - 3 or right > photo.width - 3:
        return "runs off the photo"
    if wide > tall * 1.35:
        return "too wide for one bottle"
    if solid[top : bottom + 1, left : right + 1].mean() < 0.35:
        return "full of holes"
    if ((alpha > 0.15) & (alpha < 0.85)).sum() > solid.sum() * 0.12:
        return "unclear edges"
    return None


def stand(bottle: Image.Image) -> Image.Image:
    box = bottle.getchannel("A").point(lambda value: 255 * (value > SOLID)).getbbox()
    assert box is not None
    around = (max(0, box[0] - 3), max(0, box[1] - 3), min(bottle.width, box[2] + 3), min(bottle.height, box[3] + 3))
    scale = min(FRAME[0] * WIDEST / (box[2] - box[0]), FRAME[1] * TALLEST / (box[3] - box[1]), STRETCH)
    cut = bottle.crop(around)
    # Blend in premultiplied color, or the edges pick up whatever lies under the clear part.
    cut = cut.convert("RGBa").resize((round(cut.width * scale), round(cut.height * scale)), Image.Resampling.LANCZOS).convert("RGBA")
    frame = Image.new("RGBA", FRAME)
    middle = ((box[0] + box[2]) / 2 - around[0]) * scale
    foot = (box[3] - around[1]) * scale
    frame.paste(cut, (round(FRAME[0] / 2 - middle), round(FRAME[1] * FOOT - foot)))
    return frame


def save(bottle: Image.Image, folder: Path) -> None:
    folder.mkdir(exist_ok=True)
    small = bottle.convert("RGBa").resize((375, 500), Image.Resampling.LANCZOS).convert("RGBA")
    for width, picture in ((750, bottle), (375, small)):
        picture.save(folder / f"{width}.webp", quality=88, alpha_quality=95, method=6)


def picture_of(entry: dict[str, Any], photos: Path) -> tuple[bytes, Image.Image] | None:
    """The photo, fetched once and kept. None when there is none, or it cannot be read."""
    saved = photos / hashlib.sha256(entry["image_url"].encode()).hexdigest()[:20]
    if not saved.exists():
        try:
            data = fetch(entry["image_url"])
        except urllib.error.HTTPError as error:
            if error.code in (401, 403, 429):
                raise Refused(str(error.code)) from error
            if error.code in (404, 410):
                return None
            raise NotFetched(str(error)) from error
        except (OSError, http.client.HTTPException) as error:
            raise NotFetched(repr(error)) from error
        saved.write_bytes(data)
        time.sleep(0.25)
    data = saved.read_bytes()
    try:
        photo = Image.open(io.BytesIO(data))
        if photo.has_transparency_data:
            # Whatever color lies under the clear part, often black, was never meant to be seen.
            photo = photo.convert("RGBA")
            photo = Image.alpha_composite(Image.new("RGBA", photo.size, "white"), photo)
        return data, photo.convert("RGB")
    # Pillow reports a broken PNG as a syntax error, and refuses a picture that is far too big.
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        return None


def main() -> int:
    arguments = argparse.ArgumentParser()
    arguments.add_argument("photos", type=Path)
    arguments.add_argument("out", type=Path)
    arguments.add_argument("--model", type=Path)
    arguments.add_argument("--limit", type=int, help="most photos to try")
    options = arguments.parse_args()

    options.out.mkdir(parents=True, exist_ok=True)
    log_path = options.out / "cut.jsonl"
    windows_path, rejected_path = options.out / "windows.txt", options.out / "rejected.txt"
    windows = {}
    for line in windows_path.read_text("utf8").splitlines() if windows_path.exists() else ():
        if line.strip():
            code, left, right = line.split()
            windows[code] = [float(left), float(right)]
    rejected = set(rejected_path.read_text("utf8").split()) if rejected_path.exists() else set()

    tried: dict[tuple[str, str, str], dict[str, Any]] = {}
    settled: dict[tuple[str, str], bool] = {}
    for entry in read_lines(log_path) if log_path.exists() else ():
        fragrance = (entry["source"], entry["record"])
        tried[*fragrance, entry["image_url"]] = entry
        settled[fragrance] = not entry["doubt"] and entry["code"] not in rejected

    def before(entry: dict[str, Any]) -> dict[str, Any]:
        return tried.get((entry["source"], entry["record"], entry["image_url"]), {})

    def window_of(entry: dict[str, Any]) -> list[float] | None:
        """The part someone named by the code that the whole photo was cut under."""
        return windows.get(before(entry).get("whole", before(entry).get("code")))

    def waits(entry: dict[str, Any]) -> bool:
        """Not tried yet, or worth another try with what is known or at hand now."""
        last = before(entry)
        if not last or window_of(entry) != last.get("window"):
            return True
        return bool(options.model) and last["doubt"] == NOT_ON_WHITE

    model = None
    if options.model:
        import onnxruntime

        settings = onnxruntime.SessionOptions()
        settings.intra_op_num_threads = 4
        model = onnxruntime.InferenceSession(options.model, settings, providers=["CPUExecutionProvider"])
    photos = options.out / "photos"
    photos.mkdir(exist_ok=True)
    todo = [entry for entry in read_lines(options.photos) if waits(entry)]
    print(f"{len(todo)} photos waiting", flush=True)
    count, kept, failures, started = 0, 0, 0, time.monotonic()
    closed: set[str] = set()
    with log_path.open("a", encoding="utf8") as log:
        log.write("\n")
        for entry in todo:
            if options.limit is not None and count >= options.limit:
                break
            fragrance, window = (entry["source"], entry["record"]), window_of(entry)
            shop = urllib.parse.urlsplit(entry["image_url"]).netloc
            if shop in closed or (settled.get(fragrance) and not window):
                continue
            count += 1
            try:
                found = picture_of(entry, photos)
                failures = 0
            except Refused as refusal:
                closed.add(shop)
                print(f"{shop} turned this away ({refusal}), so its other photos are left out.", flush=True)
                continue
            except NotFetched as trouble:
                failures += 1
                print(f"{entry['image_url']}: {trouble}", flush=True)
                if failures > 10:
                    print("Too many failures in a row. Stopping.", flush=True)
                    return 1
                continue
            entry = dict(entry)
            if found is None:
                problem = "no photo"
            else:
                data, photo = found
                if window:
                    photo = within(photo, window)
                    entry |= {"window": window, "whole": code_for(entry, data)}
                alpha, how = trace(photo), "traced"
                if alpha is None and model:
                    alpha, how = matte(model, photo), "model"
                problem = NOT_ON_WHITE if alpha is None else doubt(photo, alpha, bool(window))
                if alpha is not None and problem != "nothing found":
                    code = code_for(entry, data, window)
                    save(stand(lift(photo, alpha)), options.out / code)
                    entry |= {"code": code, "how": how}
            kept += problem is None
            settled[fragrance] = problem is None
            log.write(json.dumps({**entry, "doubt": problem}, ensure_ascii=False) + "\n")
            log.flush()
            if count % 25 == 0:
                print(f"{count} tried, {kept} kept, {time.monotonic() - started:.0f}s", flush=True)
    print(f"Finished: {count} tried, {kept} kept", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
