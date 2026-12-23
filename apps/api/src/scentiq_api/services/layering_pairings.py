"""Published fragrance pairs, each with the page that recommends it.

These are recommendations by named writers, brands and forum members. They are shown as sources and
lift a blend's score a little. They are not measurements, and no engine score is trained on them.
"""

from __future__ import annotations

import csv
import re
import unicodedata
from dataclasses import dataclass
from functools import lru_cache
from importlib.resources import files
from typing import Literal, cast

PairKind = Literal["editorial", "brand", "community"]
PairKey = tuple[str, frozenset[str]]

# How far a published pair closes the gap to a perfect score.
PAIR_LIFT: dict[PairKind, float] = {"editorial": 0.30, "brand": 0.25, "community": 0.20}
# How many of the member's own ratings the engine's score is worth.
PRIOR_RATINGS = 2.0

# Words that name a concentration or simply repeat the house, not a different scent.
_FILLER = frozenset({"eau", "de", "du", "by", "parfum", "toilette", "the", "edp", "edt", "2018"})
_HOUSES = {"maison margiela": "maison martin margiela", "roja parfums": "roja dove"}


@dataclass(frozen=True)
class KnownPair:
    kind: PairKind
    source: str
    url: str


def _fold(value: str) -> str:
    text = unicodedata.normalize("NFKD", value.lower().replace("&", " and "))
    text = "".join(letter for letter in text if not unicodedata.combining(letter))
    return re.sub("[^a-z0-9]+", " ", text).strip()


@lru_cache(maxsize=4096)
def name_key(brand: str, name: str) -> PairKey:
    """The same key for "Tam Dao" and "Tam Dao Eau de Toilette", but not for a flanker."""
    house = _fold(brand)
    house = _HOUSES.get(house, house)
    words = frozenset(_fold(name).split())
    return house, (words - set(house.split()) - _FILLER) or words


@lru_cache(maxsize=1)
def known_pairs() -> dict[frozenset[PairKey], tuple[KnownPair, ...]]:
    found: dict[frozenset[PairKey], tuple[KnownPair, ...]] = {}
    source = files("scentiq_api") / "data" / "layering_pairs.csv"
    for row in csv.DictReader(source.read_text(encoding="utf-8").splitlines()):
        key = frozenset(
            name_key(row[f"{side}_brand"], row[f"{side}_name"]) for side in ("first", "second")
        )
        pair = KnownPair(cast(PairKind, row["kind"]), row["source"], row["url"])
        found[key] = (*found.get(key, ()), pair)
    return found


def published_pair(first: tuple[str, str], second: tuple[str, str]) -> tuple[KnownPair, ...]:
    """Pages that recommend wearing these two ``(brand, name)`` fragrances together."""
    return known_pairs().get(frozenset({name_key(*first), name_key(*second)}), ())


def with_own_ratings(score: float, ratings: list[int]) -> float:
    """Pull a score toward the member's own 1-5 ratings of this exact blend."""
    if not ratings:
        return score
    observed = (sum(ratings) / len(ratings) - 1) / 4
    return (PRIOR_RATINGS * score + len(ratings) * observed) / (PRIOR_RATINGS + len(ratings))
