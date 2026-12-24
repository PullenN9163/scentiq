"""The browsable shelves under the lead pick on Discover.

Moods, houses and notes come from the most popular part of the catalog, are the same for
everyone and take seconds to work out, so they are kept for a day and rebuilt in the background
well before that. What a member owns or has set aside is then taken out, and each mood is put in
the order that suits their shelf.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable
from contextlib import AbstractContextManager
from dataclasses import dataclass
from math import sqrt
from threading import Event
from uuid import UUID

from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from scentiq_api.repositories.fragrances import TYPICAL_RATING
from scentiq_api.repositories.shelves import ShelfRepository
from scentiq_api.schemas.catalog import FragranceSummary
from scentiq_api.schemas.shelves import (
    DiscoveryShelvesResponse,
    HouseTile,
    LikeShelf,
    MoodShelf,
    NoteTile,
)
from scentiq_api.services.fragrances import bring_up_to_date, to_fragrance_summary
from scentiq_api.services.ttl_cache import TtlLruCache

SHELF = 12
# Kept per mood, so a shelf stays full after a member's own bottles are taken out.
_POOL = 36
_PER_HOUSE = 3
_HOUSES = 18
_NOTES = 36
_LIKE = 2
# A shelf with fewer than this looks broken rather than short.
_FEWEST = 4
# Past this share of a fragrance, more of a mood says no more about it.
_CLEARLY = 0.55


@dataclass(frozen=True)
class Mood:
    key: str
    title: str
    blurb: str
    # How much each accord says about the mood.
    accords: dict[str, float]


MOODS = (
    Mood(
        "cozy",
        "Cozy nights in",
        "Vanilla, amber and warm spice",
        {"vanilla": 1, "amber": 1, "warm-spicy": 0.9, "cinnamon": 0.8, "balsamic": 0.6},
    ),
    Mood(
        "clean",
        "Clean and airy",
        "Soft musk, water and fresh air",
        {"fresh": 1, "aquatic": 1, "ozonic": 1, "marine": 0.9, "soapy": 1, "musky": 0.5},
    ),
    Mood(
        "sun",
        "Sun on skin",
        "Coconut, salt and white flowers",
        {"tropical": 1, "coconut": 1, "salty": 0.9, "yellow-floral": 0.6, "white-floral": 0.35},
    ),
    Mood(
        "dark",
        "After dark",
        "Leather, oud and smoke",
        {"leather": 1, "oud": 1, "smoky": 0.9, "animalic": 0.8, "tobacco": 0.7, "rum": 0.7},
    ),
    Mood(
        "garden",
        "Through the garden",
        "Rose, violet and green stems",
        {"rose": 1, "violet": 0.9, "green": 0.7, "floral": 0.6, "iris": 0.5},
    ),
    Mood(
        "dessert",
        "Dessert first",
        "Caramel, cacao, coffee and almond",
        {
            "caramel": 1,
            "chocolate": 1,
            "cacao": 1,
            "coffee": 1,
            "almond": 0.9,
            "cherry": 0.8,
            "honey": 0.7,
            "nutty": 0.7,
            "sweet": 0.3,
        },
    ),
    Mood(
        "woods",
        "Into the woods",
        "Cedar, moss and damp earth",
        {"woody": 0.8, "earthy": 1, "mossy": 1, "conifer": 1, "patchouli": 0.7, "aromatic": 0.3},
    ),
    Mood(
        "morning",
        "Bright mornings",
        "Citrus, ginger and herbs",
        {"citrus": 1, "fresh-spicy": 0.7, "herbal": 0.8, "green": 0.4, "aromatic": 0.4},
    ),
)


@dataclass(frozen=True)
class _Catalog:
    moods: tuple[tuple[Mood, tuple[FragranceSummary, ...]], ...]
    houses: tuple[HouseTile, ...]
    notes: tuple[NoteTile, ...]


_CATALOG: TtlLruCache[_Catalog] = TtlLruCache(max_entries=1, ttl_seconds=24 * 3600)
_REFRESH_SECONDS = 8 * 3600
_RETRY_SECONDS = 60
# Owns nothing, so sees only what everyone does.
_NOBODY = UUID(int=0)


def mood_strength(mood: Mood, accords: dict[str, float]) -> float:
    """How much of a fragrance is the mood, from 0 to 1."""
    total = sum(accords.values())
    if not total:
        return 0.0
    return sum(weight * mood.accords.get(slug, 0.0) for slug, weight in accords.items()) / total


def standing(average: float | None, count: int, place: float) -> float:
    """How liked and how known, from 0 to 1. `place` runs from 0, the most popular, to 1."""
    fair = ((average or 0.0) * count + TYPICAL_RATING * 200) / (count + 200) / 5
    return fair * (1 - 0.6 * sqrt(place))


class ShelfService:
    def __init__(self, repository: ShelfRepository) -> None:
        self._repository = repository

    def for_member(self, user_id: UUID) -> DiscoveryShelvesResponse:
        catalog = _CATALOG.get("catalog") or self.refresh()
        owned = self._repository.owned(user_id)
        hidden = set(owned) | self._repository.set_aside(user_id)
        taste: Counter[str] = Counter()
        for name, weight in self._repository.accord_names(owned):
            taste[name] += weight  # type: ignore[assignment]
        moods = [
            MoodShelf(
                key=mood.key,
                title=mood.title,
                blurb=mood.blurb,
                items=_suited([item for item in pool if item.id not in hidden], taste)[:SHELF],
            )
            for mood, pool in catalog.moods
        ]
        response = DiscoveryShelvesResponse(
            like=self._like(user_id, owned, hidden),
            moods=[
                mood.model_copy(update={"items": [item.model_copy() for item in mood.items]})
                for mood in moods
                if len(mood.items) >= _FEWEST
            ],
            houses=[
                house.model_copy(update={"cover": house.cover.model_copy()})
                for house in catalog.houses
            ],
            notes=list(catalog.notes),
        )
        # What everyone shares is hours old, and may be from before the pictures were loaded.
        bring_up_to_date(self._repository._session, [response.moods, response.houses])
        return response

    def refresh(self) -> _Catalog:
        """Work out what is the same for everyone, and keep it."""
        catalog = self._catalog()
        # An empty catalog is one still being loaded.
        if catalog.houses:
            _CATALOG.put("catalog", catalog)
        return catalog

    def _catalog(self) -> _Catalog:
        ratings = self._repository.popular_ratings()
        accords = self._repository.popular_accords()
        pools = {mood.key: _pool(mood, ratings, accords) for mood in MOODS}
        houses = self._repository.houses(_HOUSES)
        sizes = self._repository.house_sizes([brand_id for brand_id, _, _ in houses])
        covers: dict[UUID, UUID] = {}
        for fragrance_id, (brand_id, _, _) in ratings.items():
            covers.setdefault(brand_id, fragrance_id)
        wanted = {item for pool in pools.values() for item in pool} | {
            covers[brand_id] for brand_id, _, _ in houses
        }
        summaries = {
            item.id: to_fragrance_summary(item)
            for item in self._repository.summaries(_NOBODY, wanted)
        }
        return _Catalog(
            moods=tuple(
                (mood, tuple(summaries[item] for item in pools[mood.key] if item in summaries))
                for mood in MOODS
            ),
            houses=tuple(
                HouseTile(
                    name=name,
                    slug=slug,
                    fragrances=sizes.get(brand_id, 0),
                    cover=summaries[covers[brand_id]],
                )
                for brand_id, name, slug in houses
                if covers[brand_id] in summaries
            ),
            notes=tuple(
                NoteTile(name=name, slug=slug) for name, slug, _ in self._repository.notes(_NOTES)
            ),
        )

    def _like(self, user_id: UUID, owned: list[UUID], hidden: set[UUID]) -> list[LikeShelf]:
        near = self._repository.reminders(owned)
        chosen: list[tuple[UUID, list[UUID]]] = []
        shown: set[UUID] = set()
        for anchor in owned:
            items = [item for item in near.get(anchor, []) if item not in hidden | shown][:SHELF]
            if len(items) >= _FEWEST:
                chosen.append((anchor, items))
                shown.update(items)
            if len(chosen) == _LIKE:
                break
        summaries = {
            item.id: to_fragrance_summary(item)
            for item in self._repository.summaries(
                user_id, {anchor for anchor, _ in chosen} | shown
            )
        }
        return [
            LikeShelf(
                owned=summaries[anchor],
                items=[summaries[item] for item in items if item in summaries],
            )
            for anchor, items in chosen
            if anchor in summaries
        ]


def keep_warm(
    sessions: Callable[[], AbstractContextManager[Session]],
    stop: Event,
    failed: Callable[[], None] = lambda: None,
) -> None:
    """Build the shared shelves now and again every few hours, until told to stop."""
    while True:
        try:
            with sessions() as session:
                ready = bool(ShelfService(ShelfRepository(session)).refresh().houses)
        except SQLAlchemyError:
            ready = False
            failed()
        if stop.wait(_REFRESH_SECONDS if ready else _RETRY_SECONDS):
            return


def _pool(
    mood: Mood,
    ratings: dict[UUID, tuple[UUID, float | None, int]],
    accords: dict[UUID, dict[str, float]],
) -> list[UUID]:
    """The best-liked fragrances that are mostly the mood, without one house taking over."""
    scored = sorted(
        (
            (
                min(mood_strength(mood, accords.get(fragrance_id, {})) / _CLEARLY, 1.0)
                * standing(average, count, place / len(ratings)),
                str(fragrance_id),
                fragrance_id,
                brand_id,
            )
            # Popular fragrances arrive most popular first.
            for place, (fragrance_id, (brand_id, average, count)) in enumerate(ratings.items())
        ),
        reverse=True,
    )
    taken: Counter[UUID] = Counter()
    pool: list[UUID] = []
    for score, _, fragrance_id, brand_id in scored:
        if score <= 0 or len(pool) == _POOL:
            break
        if taken[brand_id] < _PER_HOUSE:
            taken[brand_id] += 1
            pool.append(fragrance_id)
    return pool


def _suited(items: list[FragranceSummary], taste: Counter[str]) -> list[FragranceSummary]:
    """Keep the shelf's own order, and move what shares accords with the member's bottles up."""
    size = sqrt(sum(value * value for value in taste.values()))
    if not size:
        return items

    def score(entry: tuple[int, FragranceSummary]) -> float:
        place, item = entry
        overlap = sum(taste[name] for name in item.top_accords) / (
            size * sqrt(len(item.top_accords) or 1)
        )
        return 0.6 * (1 - place / len(items)) + 0.4 * overlap

    return [item for _, item in sorted(enumerate(items), key=score, reverse=True)]
