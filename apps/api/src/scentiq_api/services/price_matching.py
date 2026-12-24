"""Deciding which shop listings really are a given fragrance.

A wrong price is worse than none, so a listing counts only when its house, name and strength all
agree and every other word in its title is one that shops add to anything.
"""

from __future__ import annotations

import re
import unicodedata
from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, replace
from decimal import Decimal, InvalidOperation
from functools import lru_cache
from statistics import median

from scentiq_api.catalog_import.normalize import (
    fold,
    name_key,
    normalize_gender,
    parse_concentration,
    without_concentrations,
)

# For each size, so that travel sprays, the cheapest, do not push out full bottles.
MAX_OFFERS = 10
_SMALLEST_BOTTLE_ML = Decimal(5)
# Beyond these a listing holds a typing mistake, and the database has no room for it.
_LARGEST_BOTTLE_ML = Decimal(10_000)
_HIGHEST_PRICE = Decimal(100_000)
_ML_PER_OUNCE = Decimal("29.5735")
# Shops round ounces every which way: 1.6, 1.7 and 1.69 oz are all a 50 ml bottle.
_BOTTLE_SIZES = tuple(
    Decimal(size) / 10
    for size in (
        *(50, 60, 70, 75, 80, 90, 100, 120, 140, 150, 180, 200, 250, 300, 350, 400, 500, 600),
        *(650, 700, 750, 800, 900, 950, 1000, 1100, 1200, 1250, 1500, 1750, 1800, 2000, 2200),
        *(2400, 2500),
        *(3000, 4000, 5000, 10000),
    )
)
_ROUNDING = Decimal("0.06")
# Millilitres are printed on the bottle. Only a converted "98 ml" or "29.6 ml" is a rounder size.
_METRIC_ROUNDING = Decimal("0.035")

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
    ("jo malone london", "jo malone"),
    ("bvlgari", "bulgari"),
)
# What a house may leave off the end of its name, as in "Lattafa Perfumes".
_TRADE = {"beauty", "cosmetics", "fragrances", "parfums", "perfume", "perfumes"}
# Not sprays at all. A listing must say so, and then its words are no warning.
_KINDS = {
    "Perfume Oil": re.compile(r"\bperfume\s+oil\b"),
    "Solid Perfume": re.compile(r"\bsolid\s+perfume\b"),
    "Body Spray": re.compile(r"\bbody\s+spray\b"),
    "After Shave": re.compile(r"\bafter\s*-?\s*shave\b"),
}
# "N°5", "No.5" and "No 5".
_NUMBER_SIGN = re.compile(r"\bn(?:[°º]|o\.?|\.)?\s*(?=\d)")
# Strengths shops use for the same thing.
_STRENGTHS = {
    "Extrait": "Parfum",
    "Extrait de Parfum": "Parfum",
    "Eau de Cologne": "Cologne",
}
# What a title says outright. "Parfum" and "Cologne" on their own are left for `_stated`.
_OUTRIGHT = (
    (re.compile(r"\bextrait(?:\s+de\s+parfum)?\b"), "Parfum"),
    (re.compile(r"\beau\s+de\s+parfum\b|\bedp\b"), "Eau de Parfum"),
    (re.compile(r"\beau\s+de\s+toilette\b|\bedt\b"), "Eau de Toilette"),
    (re.compile(r"\beau\s+de\s+cologne\b|\bedc\b"), "Cologne"),
)
# A year in a name is an edition, as in "Dior Homme 2020", or the name itself, as in "1740".
_YEAR = re.compile(r"\b(?:17|18|19|20)\d{2}\b")
_USED = re.compile(r"(?<!never )(?<!not )(?<!un)\bused\b|\bpre\s*-?\s*owned\b|\brefurbished\b")
_LOOSE = {"cologne": "Cologne", "extrait": "Parfum", "parfum": "Parfum"}
# "J'adore", which shops also write "Jadore".
_ELIDED = re.compile(r"\w+(?:['\u2019]\w+)+")
_ARTICLES = {"l", "la", "le", "les"}
_FOR_MEN, _FOR_WOMEN = _MEN - {"pour"}, _WOMEN - {"pour"}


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
    # What its title says outright, if anything.
    strength: str | None = None


@dataclass(frozen=True)
class Wanted:
    """A fragrance to find, and what else its house sells that could be taken for it."""

    house: str
    name: str
    concentration: str | None = None
    gender: str | None = None
    release_year: int | None = None
    # The line it belongs to, as in "Replica" or "Private Blend", which shops often add.
    line: str | None = None
    # Of the house's other entries by the same name. None is one whose strength is not known.
    other_strengths: frozenset[str | None] = frozenset()
    other_genders: frozenset[str] = frozenset()
    # The `strength_words` in those entries' names.
    other_words: frozenset[str] = frozenset()
    # `key_of` everything else from the house.
    other_names: frozenset[str] = frozenset()

    @property
    def strength(self) -> str | None:
        return strength_of(self.concentration) or strength_of(self.name)

    @property
    def recognizable(self) -> bool:
        """Whether a title could be told to be about it. Not when it is in another alphabet."""
        return bool(fold(self.house) and fold(self.name))

    @property
    def query(self) -> str:
        """What to type into a shopping search."""
        # Whole words, since "Avon" is not named by "Savon Blanc".
        named = f" {fold(self.house)} " in f" {fold(self.name)} "
        parts = [] if named else [self.house]
        parts.append(self.name)
        if self.concentration and strength_of(self.name) is None:
            parts.append(self.concentration.replace("_", " "))
        return " ".join(" ".join(parts).split())


def strength_of(text: str | None) -> str | None:
    found = parse_concentration(text.replace("_", " ")) if text else None
    return _STRENGTHS.get(found, found) if found else None


def _plain(text: str) -> str:
    normalized = unicodedata.normalize("NFKD", text)
    plain = "".join(char for char in normalized if not unicodedata.combining(char)).casefold()
    return _NUMBER_SIGN.sub("no ", plain)


def key_of(name: str, house: str) -> str:
    """`name_key`, with every way to write "No 5" made one."""
    return name_key(_plain(name), house)


def _bottle_size(value: Decimal, rounding: Decimal) -> Decimal:
    if value > _LARGEST_BOTTLE_ML:
        return value
    nearest = min(_BOTTLE_SIZES, key=lambda size: abs(size - value))
    return nearest if abs(nearest - value) <= nearest * rounding else value.quantize(Decimal("1"))


def _sizes(
    pattern: re.Pattern[str], text: str, unit: Decimal, rounding: Decimal = _ROUNDING
) -> list[Decimal]:
    found = []
    for match in pattern.findall(text):
        try:
            value = Decimal(match.replace(",", ".")) * unit
        except InvalidOperation:
            continue
        if value > 0:
            found.append(_bottle_size(value, rounding))
    return found


def size_of(title: str) -> Decimal | None:
    """The bottle size a title states, in ml. None when it states none, or more than one."""
    text = _plain(title)
    metric = _sizes(_MILLILITRES, text, Decimal(1), _METRIC_ROUNDING)
    imperial = _sizes(_OUNCES, text, _ML_PER_OUNCE)
    if len(metric) > 1 or len(imperial) > 1:
        # Also when both are alike: "50ml + 50ml" is two bottles.
        return None
    if metric and imperial:
        ml, ounces = metric[0], imperial[0]
        return ml if abs(ml - ounces) <= ml * Decimal("0.12") else None
    return next(iter(metric or imperial), None)


def _words(text: str) -> set[str]:
    return set(fold(text).split())


def _house_words(house: str, title: set[str]) -> set[str] | None:
    """Every word the title may use for the house, or None when it names another."""
    own = fold(house)
    first, _, last = own.rpartition(" ")
    also = {first} if first and last in _TRADE else set()
    names = [
        {word for word in name.split() if word not in _SMALL_WORDS} or set(name.split())
        for name in {own}.union(also, *(group for group in _SAME_HOUSE if own in group))
    ]
    return set().union(*names) if any(name and name <= title for name in names) else None


def _stated(wanted: Wanted, title: str, house: set[str]) -> set[str]:
    """The strengths a title states. More than one means that it is unclear."""
    text, found = fold(title), set()
    for pattern, strength in _OUTRIGHT:
        text, count = pattern.subn(" ", text)
        if count:
            found.add(strength)
    # "Cologne" alone is what American shops call anything for men, so it says nothing. "Parfum"
    # alone says nothing either when it belongs to the house or the name.
    loose = "parfum" in text.split() and "parfum" not in house
    if loose and wanted.strength != "Parfum" and "parfum" in _loose_words(wanted.name):
        loose = False
    if loose and (not found or "Parfum" in wanted.other_strengths | {wanted.strength}):
        found.add("Parfum")
    return found


def _loose_words(name: str) -> list[str]:
    text = fold(name)
    for pattern, _ in _OUTRIGHT:
        text = pattern.sub(" ", text)
    return text.split()


def strength_words(name: str) -> frozenset[str]:
    """Strengths that are part of a name, as in "Allure Homme Sport Cologne", an eau de toilette."""
    return frozenset(_LOOSE.keys() & _loose_words(name))


def gender_of(gender: str | None, name: str) -> str | None:
    """Who it is for, from its name when the catalog does not say."""
    return gender or normalize_gender(" ".join(re.findall(r"\bfor (?:women|men)\b", fold(name))))


def _gender_agrees(wanted: Wanted, extra: set[str]) -> bool:
    """Whether the words beside the name could be about this one, for men or for women."""
    said = {
        gender for gender, words in (("male", _FOR_MEN), ("female", _FOR_WOMEN)) if extra & words
    }
    gender = gender_of(wanted.gender, wanted.name)
    if gender in ("male", "female"):
        if said - {gender}:
            return False
    elif len(said) == 1:
        # "Guilty Pour Homme" is not the "Guilty" that is for everyone.
        return False
    return bool(said) or not wanted.other_genders - {gender}


def _telling(name: str) -> Counter[str]:
    """The words of a key that say which fragrance it is, counted."""
    words = name.split()
    return Counter(word for word in words if word not in _SMALL_WORDS) or Counter(words)


@dataclass(frozen=True)
class _Prepared:
    """What every listing is compared with, worked out once."""

    wanted: Wanted
    # The words that say which fragrance it is, counted. None for "Eau de Parfum".
    own: Counter[str]
    key: str
    # The same for everything else from the house.
    others: tuple[tuple[str, Counter[str]], ...]
    # Its words with an apostrophe, each beside a pattern for how shops write it without.
    elided: tuple[tuple[re.Pattern[str], str], ...]


@lru_cache(maxsize=256)
def _prepared(wanted: Wanted) -> _Prepared:
    wanted = replace(wanted, name=_plain(wanted.name))
    key = key_of(wanted.name, wanted.house)
    others = {_plain(name) for name in wanted.other_names}
    return _Prepared(
        wanted,
        _telling(key),
        key,
        tuple((name, _telling(name)) for name in others),
        tuple(
            (re.compile(rf"\b{re.sub(r'\W', '', word)}\b"), word)
            for word in set(_ELIDED.findall(_plain(f"{wanted.house} {wanted.name}")))
        ),
    )


def _names_another(ready: _Prepared, house: set[str], title: list[str]) -> bool:
    """Whether the title fits another fragrance from the house better, such as "Hugo The Scent"."""
    written, text = Counter(title), f" {' '.join(title)} "
    own, name = ready.own, ready.key
    everyday = not set(own) - house - _SHOP_WORDS - _MEN - _WOMEN
    fit = len(name) if f" {name} " in text else 0

    def repeated(words: set[str]) -> bool:
        return all(written[word] > 1 for word in words)

    for key, other in ready.others:
        if any(written[word] < count for word, count in other.items()):
            continue
        # "Noir de Noir" is not "Noir".
        if any(0 < own[word] < count for word, count in other.items()):
            return True
        more, less = set(other) - set(own), set(own) - set(other)
        if more - house:
            if everyday or not less:
                return True
        elif not more and not less:
            # "The Ginza" and "Ginza" differ in nothing else.
            if f" {key} " in text and len(key) > fit:
                return True
        elif less <= house and repeated(more) and not (less and repeated(less)):
            # Tommy Hilfiger sells "The Girl" and "Tommy Girl", told apart by a second "Tommy".
            return True
    return False


def match(wanted: Wanted, listing: Listing) -> Offer | None:
    """The listing as an offer for `wanted`, or None when that is not certain."""
    shop = " ".join(listing.shop.split())[:120]
    if listing.currency != "USD" or not 0 < listing.price <= _HIGHEST_PRICE or not shop:
        return None
    if fold(shop).startswith(_RESALE):
        return None

    title = _plain(listing.title)
    ready = _prepared(wanted)
    wanted, own = ready.wanted, ready.own
    for joined, word in ready.elided:
        title = joined.sub(word, title)
    kind = _KINDS.get(wanted.strength or "")
    if kind is not None:
        title, count = kind.subn(" ", title)
        if not count:
            return None
    name = _plain(f"{wanted.house} {wanted.name}")
    # A word is no warning when it is part of a name, as in "Body Kouros" or "The Body Shop".
    said = {found.group() for found in _NOT_ONE_NEW_BOTTLE.finditer(title)}
    if any(not re.search(rf"\b{re.escape(phrase)}\b", name) for phrase in said):
        return None
    if _USED.search(_plain(listing.remarks)):
        return None
    size = size_of(title)
    if size is None or not _SMALLEST_BOTTLE_ML <= size <= _LARGEST_BOTTLE_ML:
        return None

    bare = _OUNCES.sub(" ", _MILLILITRES.sub(" ", title))
    all_words = _words(bare)
    house = _house_words(wanted.house, all_words)
    if house is None:
        return None
    strength, stated = wanted.strength, _stated(wanted, title, house)
    if kind is not None:
        if stated:
            return None
    elif len(stated) > 1 or (not stated and wanted.other_strengths - {strength or None}):
        return None
    if stated and (stated != {strength} if strength else stated <= wanted.other_strengths):
        return None
    inside, loose = strength_words(wanted.name) - house, strength_words(title) - house
    if any(word not in loose and _LOOSE[word] not in stated for word in inside):
        return None
    if loose & (wanted.other_words - inside):
        # "Allure Homme Sport" is not "Allure Homme Sport Cologne".
        return None
    if not stated and kind is None and any(found.search(wanted.name) for found, _ in _OUTRIGHT):
        # "Sauvage Eau de Parfum" is named apart from a plain "Sauvage".
        return None
    # Without the strength, whose "Eau" would otherwise make "Sauvage" an "Eau Sauvage".
    spelled = without_concentrations(fold(bare)).split()
    written, words = Counter(spelled), set(spelled)
    years = set(_YEAR.findall(fold(wanted.name)))
    named = set(own) or _words(wanted.name)
    if own:
        # The house's own words count for the name only when they are there twice.
        spare = 1 if named <= house else 0
        if any(written[word] < count + spare for word, count in own.items()):
            return None
        # "Le Male Le Parfum" is not "Le Male".
        articles = Counter(word for word in ready.key.split() if word in _ARTICLES)
        if any(written[word] > articles[word] + (word in house) for word in _ARTICLES):
            return None
    elif not named or not named <= all_words:
        # Some are called nothing but their strength.
        return None
    if not years <= all_words:
        return None
    if not _gender_agrees(wanted, all_words - set(own) - house):
        return None
    if _names_another(ready, house, spelled):
        return None
    allowed = _SHOP_WORDS | house | years | _MEN | _WOMEN
    if wanted.line:
        allowed = allowed | _words(wanted.line)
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
        strength=next(iter(stated), None),
    )


def best_offers(wanted: Wanted, listings: Iterable[Listing]) -> list[Offer]:
    """Each shop's lowest price for each size, cheapest first, without the implausible ones."""
    offers = [offer for listing in listings if (offer := match(wanted, listing)) is not None]
    if wanted.strength is None and len({offer.strength for offer in offers} - {None}) > 1:
        # Shops sell it in several strengths, and nothing says which of them this one is.
        return []
    lowest: dict[tuple[str, Decimal], Offer] = {}
    for offer in offers:
        key = (offer.shop.casefold(), offer.size_ml)
        if key not in lowest or offer.price < lowest[key].price:
            lowest[key] = offer
    by_size: defaultdict[Decimal, list[Decimal]] = defaultdict(list)
    for offer in lowest.values():
        by_size[offer.size_ml].append(offer.price)
    kept: list[Offer] = []
    shown: Counter[Decimal] = Counter()
    for offer in sorted(lowest.values(), key=lambda offer: (offer.price, offer.shop)):
        prices = by_size[offer.size_ml]
        # Far below what every other shop asks is a counterfeit, a deposit or something else.
        if len(prices) >= 3 and offer.price < median(prices) * Decimal("0.35"):
            continue
        if shown[offer.size_ml] < MAX_OFFERS:
            shown[offer.size_ml] += 1
            kept.append(offer)
    return kept
