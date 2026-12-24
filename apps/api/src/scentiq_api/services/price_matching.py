"""Deciding which shop listings really are a given fragrance.

A wrong price is worse than none, so a listing counts only when its house, name and strength all
agree and every other word in its title is one that shops add to anything.
"""

from __future__ import annotations

import re
import unicodedata
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from statistics import median

from scentiq_api.catalog_import.normalize import (
    fold,
    name_key,
    parse_concentration,
    without_concentrations,
)

MAX_OFFERS = 24
_SMALLEST_BOTTLE_ML = Decimal(5)
_ML_PER_OUNCE = Decimal("29.5735")
# Shops round ounces every which way: 1.6, 1.7 and 1.69 oz are all a 50 ml bottle.
_BOTTLE_SIZES = tuple(
    Decimal(size) / 10
    for size in (
        *(50, 60, 70, 75, 80, 90, 100, 120, 140, 150, 180, 200, 250, 300, 350, 400, 500, 600),
        *(650, 700, 750, 800, 900, 1000, 1100, 1200, 1250, 1500, 1750, 1800, 2000, 2200, 2500),
        *(3000, 4000, 5000, 10000),
    )
)
_ROUNDING = Decimal("0.06")

_MILLILITRES = re.compile(r"(\d+(?:[.,]\d+)?)\s*-?\s*(?:ml|mls|millilit(?:er|re)s?)\b")
_OUNCES = re.compile(r"(\d*[.,]?\d+)\s*-?\s*(?:fl\.?|fluid)?\s*-?\s*(?:oz|ounces?)\b")
_NOT_ONE_NEW_BOTTLE = re.compile(
    r"""\b(?:
        testers?|samples?|samplers?|vials?|decants?|decanted|splits?|refills?|recharge|
        sets?|gifts?|coffrets?|bundles?|duo|trio|collections?|kits?|
        \d+\s*(?:pcs?|pieces?|packs?|counts?|ct)|packs?\s+of|lots?\s+of|\d+\s*x\s*\d+|
        used|pre\s*-?\s*owned|preowned|refurbished|open\s+box|unboxed|damaged|partial|vintage|
        (?:no|without|missing)\s+(?:box|cap)|unbox|empty|
        inspired|impressions?|dupes?|clones?|alternatives?|similar|compare[ds]?|version|types?|
        smells?\s+like|our|
        lotions?|creams?|gels?|soaps?|shampoo|conditioner|deodorants?|sticks?|candles?|
        diffusers?|balms?|powders?|wash|mists?|after\s*-?\s*shaves?|body|hair|room|car|
        roll\s*-?\s*on|rollerballs?|oils?|atomi[sz]ers?|solid|minis?|miniatures?
    )\b""",
    re.VERBOSE,
)
# People reselling their own bottles, where condition and authenticity are anyone's guess.
_RESALE = (
    "ebay",
    "mercari",
    "poshmark",
    "etsy",
    "depop",
    "vinted",
    "grailed",
    "offerup",
    "facebook",
    "whatnot",
    "tiktok",
    "temu",
    "aliexpress",
    "dhgate",
)
_SMALL_WORDS = {"by", "for", "s", "the", "and", "of", "de", "d", "in", "with", "a"}
_SHOP_WORDS = _SMALL_WORDS | {
    "spray", "sprays", "natural", "vaporisateur", "vaporizer", "vapo", "perfume", "perfumes",
    "fragrance", "fragrances", "scent", "cologne", "parfum", "parfums", "new", "nib", "sealed",
    "authentic", "genuine", "original", "box", "boxed", "brand", "bottle", "luxury", "unisex",
    "size", "full", "retail", "edp", "edt", "edc",
}  # fmt: skip
_MEN = {"men", "mens", "man", "him", "his", "male", "homme", "pour", "masculine", "gentleman"}
_WOMEN = {"women", "womens", "woman", "her", "hers", "female", "femme", "pour", "ladies", "lady"}
# Names that shops use for the same house.
_SAME_HOUSE = (
    ("yves saint laurent", "saint laurent", "ysl"),
    ("christian dior", "dior"),
    ("giorgio armani", "armani"),
    ("jean paul gaultier", "gaultier"),
    ("dolce and gabbana", "d g"),
    ("maison francis kurkdjian", "mfk"),
    ("maison margiela", "maison martin margiela"),
    ("by kilian", "kilian"),
    ("paco rabanne", "rabanne"),
    ("thierry mugler", "mugler"),
    ("bvlgari", "bulgari"),
)
# Strengths shops use for the same thing.
_STRENGTHS = {
    "Extrait": "Parfum",
    "Extrait de Parfum": "Parfum",
    "Eau de Cologne": "Cologne",
}
# "Cologne" alone is what American shops call anything for men, so it says nothing.
_VAGUE = "Cologne"


@dataclass(frozen=True)
class Listing:
    """One result from a shopping search."""

    title: str
    shop: str
    price: Decimal
    currency: str
    url: str | None = None
    # Anything else printed with it, such as "Used" or "Pre-owned".
    remarks: str = ""
    image_url: str | None = None


@dataclass(frozen=True)
class Offer:
    shop: str
    size_ml: Decimal
    price: Decimal
    url: str | None
    image_url: str | None = None


@dataclass(frozen=True)
class Wanted:
    """A fragrance to find, with the strengths that its house sells under other entries."""

    house: str
    name: str
    concentration: str | None = None
    gender: str | None = None
    release_year: int | None = None
    other_strengths: frozenset[str] = frozenset()

    @property
    def strength(self) -> str | None:
        return strength_of(self.concentration) or strength_of(self.name)

    @property
    def query(self) -> str:
        """What to type into a shopping search."""
        parts = [self.house] if fold(self.house) not in fold(self.name) else []
        parts.append(self.name)
        if self.concentration and strength_of(self.name) is None:
            parts.append(self.concentration.replace("_", " "))
        return " ".join(" ".join(parts).split())


def strength_of(text: str | None) -> str | None:
    found = parse_concentration(text.replace("_", " ")) if text else None
    return _STRENGTHS.get(found, found) if found else None


def _plain(text: str) -> str:
    normalized = unicodedata.normalize("NFKD", text)
    return "".join(char for char in normalized if not unicodedata.combining(char)).casefold()


def _bottle_size(value: Decimal) -> Decimal:
    nearest = min(_BOTTLE_SIZES, key=lambda size: abs(size - value))
    return nearest if abs(nearest - value) <= nearest * _ROUNDING else value.quantize(Decimal("1"))


def _sizes(pattern: re.Pattern[str], text: str, unit: Decimal) -> set[Decimal]:
    found = set()
    for match in pattern.findall(text):
        try:
            value = Decimal(match.replace(",", ".")) * unit
        except InvalidOperation:
            continue
        if value > 0:
            found.add(_bottle_size(value))
    return found


def size_of(title: str) -> Decimal | None:
    """The bottle size a title states, in ml. None when it states none, or more than one."""
    text = _plain(title)
    metric = _sizes(_MILLILITRES, text, Decimal(1))
    imperial = _sizes(_OUNCES, text, _ML_PER_OUNCE)
    if len(metric) > 1 or len(imperial) > 1:
        return None
    if metric and imperial:
        ml, ounces = next(iter(metric)), next(iter(imperial))
        return ml if abs(ml - ounces) <= ml * Decimal("0.12") else None
    return next(iter(metric or imperial), None)


def _words(text: str) -> set[str]:
    return set(fold(text).split())


def _house_words(house: str, title: set[str]) -> set[str] | None:
    """Every word the title may use for the house, or None when it names another."""
    own = fold(house)
    names = [
        {word for word in name.split() if word not in _SMALL_WORDS} or set(name.split())
        for name in {own}.union(*(group for group in _SAME_HOUSE if own in group))
    ]
    return set().union(*names) if any(name <= title for name in names) else None


def match(wanted: Wanted, listing: Listing) -> Offer | None:
    """The listing as an offer for `wanted`, or None when that is not certain."""
    shop = " ".join(listing.shop.split())[:120]
    if listing.currency != "USD" or listing.price <= 0 or not shop:
        return None
    if fold(shop).startswith(_RESALE):
        return None

    title = _plain(listing.title)
    name = _plain(wanted.name)
    # A word is no warning when it is part of the name, as in "Eau de Lotion" or "Body Kouros".
    said = {found.group() for found in _NOT_ONE_NEW_BOTTLE.finditer(title)}
    if any(not re.search(rf"\b{re.escape(phrase)}\b", name) for phrase in said):
        return None
    if re.search(r"\b(?:used|pre\s*-?\s*owned|refurbished)\b", _plain(listing.remarks)):
        return None
    size = size_of(title)
    if size is None or size < _SMALLEST_BOTTLE_ML:
        return None

    strength, stated = wanted.strength, strength_of(title)
    if stated == _VAGUE and strength != _VAGUE:
        stated = None
    if stated is None:
        if wanted.other_strengths:
            return None
    elif stated != strength if strength else stated in wanted.other_strengths:
        return None

    bare = _OUNCES.sub(" ", _MILLILITRES.sub(" ", title))
    all_words = _words(bare)
    house = _house_words(wanted.house, all_words)
    if house is None:
        return None
    named = _words(name_key(wanted.name, wanted.house)) - _SMALL_WORDS or _words(wanted.name)
    words = _words(without_concentrations(fold(bare)))
    if not named <= words | (all_words & named):
        return None
    allowed = _SHOP_WORDS | house
    if wanted.gender != "female":
        allowed = allowed | _MEN
    if wanted.gender != "male":
        allowed = allowed | _WOMEN
    if wanted.release_year:
        allowed = allowed | {str(wanted.release_year)}
    if words - named - allowed:
        return None
    return Offer(
        shop=shop,
        size_ml=size,
        price=listing.price,
        url=listing.url,
        image_url=listing.image_url,
    )


def best_offers(wanted: Wanted, listings: Iterable[Listing]) -> list[Offer]:
    """Each shop's lowest price for each size, cheapest first, without the implausible ones."""
    lowest: dict[tuple[str, Decimal], Offer] = {}
    for listing in listings:
        offer = match(wanted, listing)
        if offer is None:
            continue
        key = (offer.shop.casefold(), offer.size_ml)
        if key not in lowest or offer.price < lowest[key].price:
            lowest[key] = offer
    by_size: defaultdict[Decimal, list[Decimal]] = defaultdict(list)
    for offer in lowest.values():
        by_size[offer.size_ml].append(offer.price)
    # Far below what every other shop asks is a counterfeit, a deposit or a different product.
    kept = [
        offer
        for offer in lowest.values()
        if len(by_size[offer.size_ml]) < 3
        or offer.price >= median(by_size[offer.size_ml]) * Decimal("0.35")
    ]
    return sorted(kept, key=lambda offer: (offer.price, offer.shop))[:MAX_OFFERS]
