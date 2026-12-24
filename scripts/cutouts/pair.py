"""Finds fragrances without a picture that are pictured under another entry.

    apps/api/.venv/Scripts/python scripts/cutouts/pair.py datasets PAIRS PHOTOS

Sources often list one fragrance twice, a year apart or with its strength in the name. PAIRS gets one
JSON line for each fragrance that can use a picture the catalog already shows. A wrong bottle is worse
than a plain one, so anything with another strength, another product or two likely answers is left out,
and one with no known strength is used only when the name comes in a single one.
PHOTOS gets the rest that have a shop photo to cut out, for cut.py. Reads the raw datasets; takes three minutes.
See README.md.
"""

import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

from scentiq_api.catalog_import.__main__ import _SOURCES, _read_records
from scentiq_api.catalog_import.match import load_aliases_csv
from scentiq_api.catalog_import.merge import CanonicalFragrance, build_canonical_catalog
from scentiq_api.catalog_import.normalize import fold, parse_concentration, without_concentrations

CATALOG_PHOTO = re.compile(r"^https://fimgs\.net/mdimg/perfume/375x500\.(\d+)\.jpg$")
# Two names for one strength.
SAME_STRENGTH = {"Extrait": "Parfum", "Extrait de Parfum": "Parfum", "Eau de Cologne": "Cologne"}
CATALOG_PAGE = re.compile(r"-(\d+)\.html$")
YEAR = re.compile(r"\b(?:18|19|20)\d\d\b")
# Sold in something other than the perfume's own bottle.
OTHER_PRODUCT = re.compile(
    r"\b(?:after ?shave|splash|balm|solid|oil|attar|mist|body|hair|deodorant|stick|roll ?on|candle|"
    r"soap|lotion|cream|gel|powder|refill|travel|mini|room|home)\b"
)
# Each year's edition has its own bottle.
EDITION = re.compile(
    r"\b(?:limited|edition|collector|summer|winter|spring|autumn|christmas|holiday|anniversary)\b"
)
YEARS_APART = 3


def houses(brand: str) -> set[str]:
    """ "Axe / Lynx" goes by either name."""
    return {key for part in (brand, *brand.split("/")) if (key := fold(part))}


def bare_name(name: str, brand: str) -> str:
    """The name alone, without the house, year and strength that some sources write into it."""
    text = f" {fold(name)} "
    for house in sorted(houses(brand), key=len, reverse=True):
        if (shorter := text.replace(f" {house} ", " ", 1)).strip():
            text = shorter
    without = " ".join(YEAR.sub(" ", without_concentrations(text)).split())
    return without or " ".join(text.split())


def products(item: CanonicalFragrance) -> set[str]:
    return set(OTHER_PRODUCT.findall(fold(f"{item.name} {item.concentration or ''}")))


def strength_of(text: str | None) -> str | None:
    found = parse_concentration(text.replace("_", " ")) if text else None
    return SAME_STRENGTH.get(found, found) if found else None


def strength(item: CanonicalFragrance) -> str | None:
    return strength_of(item.concentration) or strength_of(item.name)


def closeness(
    item: CanonicalFragrance, other: CanonicalFragrance, strengths: set[str]
) -> tuple[int, int] | None:
    """How surely both are one fragrance, lowest first. None when they may well not be.

    `strengths` are all those known under this house and name.
    """
    if products(item) != products(other):
        return None
    apart = (
        abs(item.release_year - other.release_year)
        if item.release_year and other.release_year
        else None
    )
    if EDITION.search(fold(item.name)) and apart != 0:
        return None
    if apart is not None and apart > YEARS_APART:
        return None
    mine, its = strength(item), strength(other)
    if mine and its:
        return (0, 9 if apart is None else apart) if mine == its else None
    # One that says nothing could be any of them, and an extrait usually has a bottle of its own.
    if len(strengths) > 1 or "Parfum" in strengths:
        return None
    return (1, 9 if apart is None else apart)


def main() -> int:
    datasets, pairs, photos = (Path(argument) for argument in sys.argv[1:4])
    records, _, _ = _read_records(datasets / "raw", set(_SOURCES))
    catalog = build_canonical_catalog(
        records,
        load_aliases_csv(datasets / "mappings" / "brand_aliases.csv"),
        {},
        accord_aliases=load_aliases_csv(datasets / "mappings" / "accord_aliases.csv"),
    )
    pictured: defaultdict[tuple[str, str], list[tuple[str, CanonicalFragrance]]] = defaultdict(list)
    strengths: defaultdict[tuple[str, str], set[str]] = defaultdict(set)
    missing = []
    for item in catalog.fragrances:
        if known := strength(item):
            for house in houses(item.brand):
                strengths[house, bare_name(item.name, item.brand)].add(known)
        if found := CATALOG_PHOTO.match(item.image_url or ""):
            for house in houses(item.brand):
                pictured[house, bare_name(item.name, item.brand)].append((found[1], item))
        else:
            missing.append(item)

    counts: Counter[str] = Counter()
    with pairs.open("w", encoding="utf8") as paired, photos.open("w", encoding="utf8") as shop:
        for item in sorted(missing, key=lambda item: (-(item.rating_count or 0), str(item.id))):
            source = item.sources[0]
            line = {
                "source": source.source,
                "record": source.source_record_id,
                "name": item.name,
                "house": item.brand,
                "year": item.release_year,
            }
            # A page on the catalog site has a picture of its own.
            pages = (CATALOG_PAGE.search(each.source_url or "") for each in item.sources
                     if each.source.startswith("fra_"))  # fmt: skip
            if own := next((page[1] for page in pages if page), None):
                paired.write(json.dumps({**line, "photo": own, "like": "its own page"}) + "\n")
                counts["own page"] += 1
                continue
            name = bare_name(item.name, item.brand)
            likely = sorted(
                {
                    (close, photo, other.name, other.release_year or 0)
                    for house in houses(item.brand)
                    for photo, other in pictured.get((house, name), ())
                    if (close := closeness(item, other, strengths[house, name])) is not None
                }
            )
            if likely and (len(likely) == 1 or likely[0][0] < likely[1][0]):
                close, photo, like, year = likely[0]
                paired.write(json.dumps({**line, "photo": photo, "like": like, "like_year": year, "closeness": close}, ensure_ascii=False) + "\n")  # fmt: skip
                counts["paired"] += 1
            elif item.image_url:
                shop.write(json.dumps({**line, "image_url": item.image_url}, ensure_ascii=False) + "\n")  # fmt: skip
                counts["shop photo"] += 1
            else:
                counts["still missing, two likely answers" if likely else "still missing"] += 1
    print(json.dumps(dict(counts.most_common())))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
