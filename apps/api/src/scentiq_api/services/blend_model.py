"""The numbers behind a blend: what it smells of, how well it fits together, and how it scores.

Pure arithmetic with no database or web code, so the calibration script in
``scripts/layering`` measures exactly what the API runs.

What the numbers are based on:

* ``harmony``: how often perfumers put two scent facets in one formula, against chance.
* ``likeness``: how much two scents share.
* ``wear``: how far wearers use both scents in the same seasons.
* ``blend``: facet shares averaged by intensity, which published odor-mixture studies found to
  predict how a mixture is perceived. Intensity grows more slowly than the number of sprays.
* ``score``: where a blend ranks among random catalog blends. 0.5 is a typical pair.

None of this measures a real liquid on skin.
"""

from __future__ import annotations

import json
from bisect import bisect_left
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from functools import lru_cache
from importlib.resources import files
from itertools import combinations, product
from math import exp
from operator import mul

from scentiq_api.services.scent_facets import FACETS, ScentProfile

FACET_KEYS = tuple(FACETS)
Vector = tuple[float, ...]
# Unscaled harmony, likeness and season agreement of two scents.
PairNumbers = tuple[float, float, float]

PROJECTION = {"intimate": 0.25, "moderate": 0.55, "strong": 0.9}
UNKNOWN_PROJECTION = 0.5
# Perceived intensity rises more slowly than the amount applied.
INTENSITY_EXPONENT = 0.6
STRONG = 0.8
MAX_PER_SCENT = 4

# How each "how adventurous" setting weighs fit, difference, season and strength.
MODES = ("safe", "balanced", "contrast", "experimental")
# A preset is a direct request, so it counts for more than fit alone.
GOAL_WEIGHT = 0.6
SCENT_GOALS = (
    "fresher",
    "warmer",
    "sweeter",
    "darker",
    "cleaner",
    "daytime",
    "evening",
    "spring",
    "summer",
    "fall",
    "winter",
)
STRENGTH_GOALS = ("softer", "more_intimate", "more_projection")
GOALS = SCENT_GOALS + STRENGTH_GOALS


@dataclass(frozen=True)
class Knowledge:
    """What the calibration script learned from the catalog."""

    rarity: dict[str, float]
    affinity: tuple[Vector, ...]
    goals: dict[str, Vector]
    quantiles: dict[str, Vector]
    formulas: int


@dataclass(frozen=True)
class Scent:
    """One fragrance, ready to blend."""

    key: str
    known: bool
    vector: Vector
    phases: tuple[Vector, Vector, Vector]
    # The affinity matrix applied to this scent, so scoring a pair is one dot product.
    reach: Vector
    goals: dict[str, float]
    projection: float | None = None
    longevity: float | None = None
    seasons: Vector | None = None

    @property
    def strength(self) -> float:
        return UNKNOWN_PROJECTION if self.projection is None else self.projection


@dataclass(frozen=True)
class Fit:
    """How two or three scents fit, before a goal or any personal history."""

    harmony: float
    likeness: float
    wear: float
    balance: float
    copies: float
    overload: float


@dataclass(frozen=True)
class Blend:
    """One scored blend."""

    scents: tuple[Scent, ...]
    sprays: tuple[int, ...]
    shares: Vector
    fit: Fit
    goal_fit: float | None
    raw: float
    score: float


def _dot(first: Sequence[float], second: Sequence[float]) -> float:
    return float(sum(map(mul, first, second, strict=True)))


def percentile(value: float, table: Sequence[float]) -> float:
    """Where ``value`` falls in a sorted table of evenly spaced quantiles, from 0 to 1."""
    if value <= table[0]:
        return 0.0
    if value >= table[-1]:
        return 1.0
    upper = bisect_left(table, value)
    low, high = table[upper - 1], table[upper]
    part = (value - low) / (high - low) if high > low else 0.5
    return (upper - 1 + part) / (len(table) - 1)


def parse_knowledge(document: dict[str, object]) -> Knowledge:
    data = json.loads(json.dumps(document))
    if tuple(data["facets"]) != FACET_KEYS:
        raise ValueError("The layering model was built for a different list of facets")
    return Knowledge(
        rarity=dict(zip(FACET_KEYS, data["rarity"], strict=True)),
        affinity=tuple(tuple(row) for row in data["affinity"]),
        goals={name: tuple(row) for name, row in data["goals"].items()},
        quantiles={name: tuple(row) for name, row in data["quantiles"].items()},
        formulas=data["formulas"],
    )


@lru_cache(maxsize=1)
def knowledge() -> Knowledge:
    source = files("scentiq_api") / "data" / "layering_model.json"
    return parse_knowledge(json.loads(source.read_text(encoding="utf-8")))


def make_scent(
    key: str,
    profile: ScentProfile,
    *,
    known: Knowledge | None = None,
    projection: float | None = None,
    longevity: float | None = None,
    seasons: Sequence[float] | None = None,
) -> Scent:
    """``seasons`` is wearers' spring, summer, fall and winter weight, in any scale."""
    facts = known or knowledge()
    vector = _vector(profile.overall)
    total = sum(seasons) if seasons else 0.0
    return Scent(
        key=key,
        known=profile.known,
        vector=vector,
        phases=(
            _vector(profile.phases[0]),
            _vector(profile.phases[1]),
            _vector(profile.phases[2]),
        ),
        reach=tuple(_dot(row, vector) for row in facts.affinity),
        goals={name: _dot(row, vector) for name, row in facts.goals.items()},
        projection=projection,
        longevity=longevity,
        seasons=tuple(value / total for value in seasons) if seasons and total > 0 else None,
    )


def _vector(shares: dict[str, float]) -> Vector:
    return tuple(shares.get(facet, 0.0) for facet in FACET_KEYS)


def pair_raw(first: Scent, second: Scent) -> PairNumbers:
    wear = 0.5
    if first.seasons and second.seasons:
        wear = 1 - sum(abs(a - b) for a, b in zip(first.seasons, second.seasons, strict=True)) / 2
    return (
        _dot(first.reach, second.vector),
        sum(map(min, first.vector, second.vector, strict=True)),
        wear,
    )


def fit(
    scents: Sequence[Scent],
    facts: Knowledge,
    cache: dict[tuple[str, str], PairNumbers] | None = None,
) -> Fit:
    harmony: list[float] = []
    likeness: list[float] = []
    wear: list[float] = []
    copies = 0.0
    for first, second in combinations(scents, 2):
        name = (first.key, second.key) if first.key < second.key else (second.key, first.key)
        pair = cache.get(name) if cache is not None else None
        if pair is None:
            pair = pair_raw(first, second)
            if cache is not None:
                cache[name] = pair
        if first.known and second.known:
            harmony.append(percentile(pair[0], facts.quantiles["harmony"]))
            likeness.append(percentile(pair[1], facts.quantiles["likeness"]))
            copies = max(copies, (pair[1] - 0.75) / 0.25)
        else:
            harmony.append(0.5)
            likeness.append(0.5)
        wear.append(pair[2])
    strong = sum(scent.projection is not None and scent.projection >= STRONG for scent in scents)
    known = [scent.projection for scent in scents if scent.projection is not None]
    return Fit(
        harmony=_weakest_led(harmony),
        likeness=_weakest_led(likeness),
        wear=_weakest_led(wear),
        balance=1 - (max(known) - min(known)) if len(known) > 1 else 0.5,
        copies=max(0.0, copies),
        overload=min(1.0, max(0, strong - 1) * 0.5),
    )


def _weakest_led(values: list[float]) -> float:
    """One great pair must not hide a poor one."""
    return 0.5 * min(values) + 0.5 * sum(values) / len(values)


def compatibility(value: Fit, mode: str) -> float:
    """How well the scents suit each other for one "how adventurous" setting."""
    different = 1 - value.likeness
    support = 0.6 * value.wear + 0.4 * value.balance
    if mode == "safe":
        base = 0.45 * value.harmony + 0.30 * value.likeness + 0.25 * support
    elif mode == "contrast":
        base = 0.30 * value.harmony + 0.50 * different + 0.20 * support
    elif mode == "experimental":
        # Unusual together, though not the most jarring combinations of all.
        unusual = 1 - abs(value.harmony - 0.2) / 0.8
        base = 0.45 * unusual + 0.35 * different + 0.20 * support
    else:
        related = 1 - abs(value.likeness - 0.5) * 2
        base = 0.50 * value.harmony + 0.25 * related + 0.25 * support
    return base - 0.15 * value.copies - 0.15 * value.overload


def intensity_shares(scents: Sequence[Scent], sprays: Sequence[int]) -> Vector:
    raw = [
        (count * scent.strength) ** INTENSITY_EXPONENT
        for scent, count in zip(scents, sprays, strict=True)
    ]
    total = sum(raw)
    return tuple(value / total for value in raw)


def presence(scents: Sequence[Scent], sprays: Sequence[int]) -> float:
    """How far the blend carries, from 0 to 1."""
    applied = sum(count * scent.strength for scent, count in zip(scents, sprays, strict=True))
    return 1 - exp(-applied / 2.5)


def goal_fit(
    scents: Sequence[Scent], sprays: Sequence[int], shares: Vector, goal: str, facts: Knowledge
) -> float:
    """How far a blend leans toward a goal, against catalog fragrances (or typical blends)."""
    if goal in STRENGTH_GOALS:
        level = percentile(presence(scents, sprays), facts.quantiles["presence"])
        if goal == "more_projection":
            return level
        if goal == "more_intimate":
            return 1 - level
    lean = sum(share * scent.goals[goal] for share, scent in zip(shares, scents, strict=True))
    leaning = percentile(lean, facts.quantiles[f"goal:{goal}"])
    return 0.5 * leaning + 0.5 * (1 - level) if goal == "softer" else leaning


def spray_total(scents: Sequence[Scent], mode: str, goal: str | None, maximum: int | None) -> int:
    strong = sum(scent.projection is not None and scent.projection >= STRONG for scent in scents)
    total = 3 if strong >= 2 else 4 if strong else 5
    if goal in ("softer", "more_intimate"):
        total = 3 if strong == 0 else 2
    elif goal == "more_projection":
        total += 1
    if mode == "safe" or goal in ("fresher", "cleaner", "daytime", "summer"):
        total = min(total, 4)
    return max(len(scents), min(total, maximum or 6))


@lru_cache(maxsize=64)
def _splits(count: int, total: int) -> tuple[tuple[int, ...], ...]:
    limit = range(1, min(MAX_PER_SCENT, total) + 1)
    return tuple(row for row in product(limit, repeat=count) if sum(row) == total)


def choose_sprays(
    scents: Sequence[Scent], mode: str, goal: str | None, maximum: int | None, facts: Knowledge
) -> tuple[int, ...]:
    """The spray split that best serves the goal while every scent can still be smelled."""
    count = len(scents)
    total = spray_total(scents, mode, goal, maximum)
    options = _splits(count, total) or ((1,) * count,)
    even = 1 / count

    def rank(sprays: tuple[int, ...]) -> tuple[float, tuple[int, ...]]:
        shares = intensity_shares(scents, sprays)
        # Without a goal the first bottle leads slightly and the rest stay even.
        drift = abs(shares[0] - (even + 0.08)) + sum(
            abs(share - (1 - even - 0.08) / (count - 1)) for share in shares[1:]
        )
        if goal is None or goal in ("more_intimate", "more_projection"):
            return (-drift, sprays)
        hidden = max(0.0, 0.6 * even - min(shares))
        return (goal_fit(scents, sprays, shares, goal, facts) - 0.12 * drift - 2 * hidden, sprays)

    return max(options, key=rank)


def score_blend(
    scents: Sequence[Scent],
    *,
    mode: str = "balanced",
    goal: str | None = None,
    maximum: int | None = None,
    facts: Knowledge | None = None,
    sprays: tuple[int, ...] | None = None,
    cache: dict[tuple[str, str], PairNumbers] | None = None,
) -> Blend:
    facts = facts or knowledge()
    sprays = sprays or choose_sprays(scents, mode, goal, maximum, facts)
    shares = intensity_shares(scents, sprays)
    fitted = fit(scents, facts, cache)
    raw = compatibility(fitted, mode)
    leaning = None
    if goal is not None:
        leaning = goal_fit(scents, sprays, shares, goal, facts)
        raw = (1 - GOAL_WEIGHT) * raw + GOAL_WEIGHT * leaning
    table = facts.quantiles.get(score_table(len(scents), mode, goal))
    return Blend(
        scents=tuple(scents),
        sprays=sprays,
        shares=shares,
        fit=fitted,
        goal_fit=leaning,
        raw=raw,
        score=percentile(raw, table) if table else raw,
    )


def score_table(count: int, mode: str, goal: str | None) -> str:
    return f"score:{count}:{mode}:{goal or 'none'}"


def mix(vectors: Iterable[Vector], shares: Sequence[float]) -> Vector:
    total = sum(shares) or 1.0
    result = [0.0] * len(FACET_KEYS)
    for vector, share in zip(vectors, shares, strict=True):
        for index, value in enumerate(vector):
            result[index] += value * share / total
    return tuple(result)


def search(
    fixed: Sequence[Scent],
    shelf: Sequence[Scent],
    size: int,
    *,
    mode: str,
    goal: str | None,
    maximum: int | None = None,
    facts: Knowledge | None = None,
    worth: Callable[[Blend], float] | None = None,
    beam: int = 8,
    thirds: int = 32,
    cache: dict[tuple[str, str], PairNumbers] | None = None,
) -> list[Blend]:
    """Best ways to complete ``fixed`` to ``size`` scents from the shelf, strongest first.

    One open place is searched completely. With two open places, the ``beam`` strongest pairs are
    tried with the ``thirds`` bottles that suit the fixed scent best. ``worth`` ranks blends in
    place of the plain score, so taste and recommendations can take part.
    """
    facts = facts or knowledge()
    cache = {} if cache is None else cache
    value = worth or (lambda blend: blend.score)

    def complete(stems: Iterable[Sequence[Scent]], partners: Iterable[Scent]) -> list[Blend]:
        partners = list(partners)
        grown: dict[frozenset[str], tuple[Scent, ...]] = {}
        for stem in stems:
            held = {scent.key for scent in stem}
            for scent in partners:
                if scent.key not in held:
                    grown.setdefault(frozenset(held | {scent.key}), (*stem, scent))
        blends = [
            score_blend(scents, mode=mode, goal=goal, maximum=maximum, facts=facts, cache=cache)
            for scents in grown.values()
        ]
        worths = {id(blend): value(blend) for blend in blends}
        return sorted(
            blends,
            key=lambda blend: (-worths[id(blend)], tuple(scent.key for scent in blend.scents)),
        )

    if not 0 < size - len(fixed) <= 2 or not fixed:
        raise ValueError("Search needs one or two open places and at least one fixed scent")
    found = complete([fixed], shelf)
    if size - len(fixed) == 1:
        return found
    return complete(
        [blend.scents for blend in found[:beam]], [blend.scents[-1] for blend in found[:thirds]]
    )
