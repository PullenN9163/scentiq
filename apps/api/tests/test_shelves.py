from collections.abc import Iterator
from contextlib import nullcontext
from decimal import Decimal
from threading import Event

import pytest
from domain_fixtures import make_brand, make_collection_item, make_fragrance, make_user
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from scentiq_api.models import (
    Accord,
    Fragrance,
    FragranceAccord,
    FragranceNote,
    FragranceSimilarity,
    Note,
    UserPreference,
)
from scentiq_api.repositories import FragranceRepository
from scentiq_api.repositories.shelves import ShelfRepository
from scentiq_api.schemas.shelves import DiscoveryShelvesResponse
from scentiq_api.services import shelves
from scentiq_api.services.shelves import MOODS, ShelfService, keep_warm, mood_strength, standing
from scentiq_api.services.ttl_cache import TtlLruCache


@pytest.fixture(autouse=True)
def fresh_cache(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setattr(shelves, "_CATALOG", TtlLruCache(max_entries=1, ttl_seconds=60))
    yield


def accord(session: Session, slug: str) -> Accord:
    found = session.query(Accord).filter_by(slug=slug).one_or_none()
    if found is None:
        found = Accord(name=slug.replace("-", " ").capitalize(), slug=slug)
        session.add(found)
        session.flush()
    return found


def scent(
    session: Session,
    name: str,
    *accords: str,
    house: str | None = None,
    popularity: int = 100,
    rating: str = "4.0",
    votes: int = 1000,
) -> Fragrance:
    item = make_fragrance(
        session, brand=make_brand(session, name=house or f"{name} House"), name=name
    )
    item.popularity_score = popularity
    item.rating_average = Decimal(rating)
    item.rating_count = votes
    for slug in accords:
        session.add(
            FragranceAccord(
                fragrance_id=item.id, accord_id=accord(session, slug).id, weight=Decimal("1.00")
            )
        )
    session.flush()
    return item


def names(response: DiscoveryShelvesResponse, mood: str) -> list[str]:
    return [item.name for shelf in response.moods if shelf.key == mood for item in shelf.items]


def test_moods_hold_fragrances_that_are_mostly_the_mood(session: Session) -> None:
    member = make_user(session, email="a@example.com")
    for index in range(5):
        scent(session, f"Vanilla {index}", "vanilla", "amber")
    scent(session, "Sea", "aquatic", "marine")
    response = ShelfService(ShelfRepository(session)).for_member(member.id)
    assert sorted(names(response, "cozy")) == [f"Vanilla {index}" for index in range(5)]
    # One match is not a shelf.
    assert "clean" not in {shelf.key for shelf in response.moods}


def test_shelves_leave_out_what_the_member_owns_or_set_aside(session: Session) -> None:
    member = make_user(session, email="a@example.com")
    other = make_user(session, email="b@example.com")
    items = [scent(session, f"Vanilla {index}", "vanilla") for index in range(7)]
    make_collection_item(session, user=member, fragrance=items[0])
    make_collection_item(session, user=other, fragrance=items[2])
    session.add(UserPreference(user_id=member.id, excluded_fragrance_ids=[str(items[1].id)]))
    session.flush()
    service = ShelfService(ShelfRepository(session))
    # The second reading comes from the shared cache and must not carry the first member's view.
    assert sorted(names(service.for_member(member.id), "cozy")) == [
        f"Vanilla {index}" for index in (2, 3, 4, 5, 6)
    ]
    assert "Vanilla 0" in names(service.for_member(other.id), "cozy")
    assert "Vanilla 2" not in names(service.for_member(other.id), "cozy")


def test_shared_shelves_show_the_current_picture(session: Session) -> None:
    member = make_user(session, email="a@example.com")
    items = [scent(session, f"Vanilla {index}", "vanilla") for index in range(5)]
    service = ShelfService(ShelfRepository(session))
    service.for_member(member.id)
    for item in items:
        item.cutout_code = f"new-{item.id}"
    session.flush()
    response = service.for_member(member.id)
    shown = [item for mood in response.moods for item in mood.items]
    shown += [house.cover for house in response.houses]
    assert shown and all(item.cutout_code == f"new-{item.id}" for item in shown)


def test_a_mood_is_ordered_to_suit_the_shelf(session: Session) -> None:
    member = make_user(session, email="a@example.com")
    for index in range(4):
        scent(session, f"Plain {index}", "vanilla", "sweet", popularity=100 - index)
    scent(session, "Spiced", "vanilla", "warm-spicy", popularity=50)
    service = ShelfService(ShelfRepository(session))
    before = names(service.for_member(member.id), "cozy").index("Spiced")
    owned = scent(session, "Owned", "warm-spicy", popularity=1)
    make_collection_item(session, user=member, fragrance=owned)
    assert names(service.for_member(member.id), "cozy").index("Spiced") < before


def test_like_shelves_start_from_the_best_rated_bottle(session: Session) -> None:
    member = make_user(session, email="a@example.com")
    loved, liked = scent(session, "Loved", "rose"), scent(session, "Liked", "rose")
    make_collection_item(session, user=member, fragrance=liked, user_rating=3)
    make_collection_item(session, user=member, fragrance=loved, user_rating=5)
    near = [scent(session, f"Near {index}", "rose") for index in range(5)]
    for rank, item in enumerate(near):
        session.add(
            FragranceSimilarity(
                fragrance_id=loved.id,
                similar_fragrance_id=item.id,
                kind="reminds_me_of",
                rank=rank + 1,
                up_votes=10 * (rank + 1),
                down_votes=0,
            )
        )
    # Mostly disagreed with, so it says nothing.
    session.add(
        FragranceSimilarity(
            fragrance_id=liked.id,
            similar_fragrance_id=near[0].id,
            kind="reminds_me_of",
            rank=1,
            up_votes=1,
            down_votes=9,
        )
    )
    session.flush()
    response = ShelfService(ShelfRepository(session)).for_member(member.id)
    assert [shelf.owned.name for shelf in response.like] == ["Loved"]
    assert [item.name for item in response.like[0].items] == [
        f"Near {index}" for index in range(4, -1, -1)
    ]


def test_houses_and_notes_can_be_browsed(session: Session) -> None:
    member = make_user(session, email="a@example.com")
    first = scent(session, "First", "rose", popularity=90)
    house = first.brand
    second = make_fragrance(session, brand=house, name="Second")
    fig = Note(name="Fig", slug="fig")
    session.add_all([fig, Note(name="Woody Notes", slug="woody-notes")])
    session.flush()
    for stage in ("top", "base"):
        session.add(FragranceNote(fragrance_id=second.id, note_id=fig.id, stage=stage))
    session.flush()
    response = ShelfService(ShelfRepository(session)).for_member(member.id)
    assert [(tile.slug, tile.fragrances, tile.cover.name) for tile in response.houses] == [
        (house.slug, 2, "First")
    ]
    assert [tile.slug for tile in response.notes] == ["fig"]
    search = FragranceRepository(session).search
    assert [item.name for item in search(member.id, house=house.slug, sort="popular")] == [
        "First",
        "Second",
    ]
    assert [item.name for item in search(member.id, note="fig")] == ["Second"]
    assert search(member.id, note="nothing-like-it") == []


def test_highest_rated_needs_more_than_a_few_votes(session: Session) -> None:
    member = make_user(session, email="a@example.com")
    scent(session, "Two votes", "rose", rating="5.0", votes=2)
    scent(session, "Thousands", "rose", rating="4.5", votes=9000)
    ranked = FragranceRepository(session).search(member.id, sort="rating")
    assert [item.name for item in ranked] == ["Thousands", "Two votes"]
    assert standing(4.5, 9000, 0) > standing(5.0, 2, 0) > standing(5.0, 2, 0.5)


def test_mood_strength_is_a_share() -> None:
    cozy = MOODS[0]
    assert mood_strength(cozy, {}) == 0
    assert mood_strength(cozy, {"vanilla": 1.0}) == 1
    assert mood_strength(cozy, {"vanilla": 0.5, "rose": 0.5}) == 0.5


class Clockwork(Event):
    """Stands in for the wait between builds, and stops after a few."""

    def __init__(self, rounds: int) -> None:
        super().__init__()
        self.waits: list[float | None] = []
        self._rounds = rounds

    def wait(self, timeout: float | None = None) -> bool:
        self.waits.append(timeout)
        return len(self.waits) >= self._rounds


def test_shared_shelves_are_ready_before_anyone_asks(session: Session) -> None:
    for index in range(4):
        scent(session, f"Vanilla {index}", "vanilla")
    stop = Clockwork(1)
    keep_warm(lambda: nullcontext(session), stop)
    assert shelves._CATALOG.get("catalog") is not None
    assert stop.waits == [shelves._REFRESH_SECONDS]


def test_a_failed_build_is_reported_and_tried_again_soon(session: Session) -> None:
    scent(session, "Vanilla", "vanilla")
    failures: list[int] = []
    attempts: list[int] = []

    def sessions() -> nullcontext[Session]:
        attempts.append(1)
        if len(attempts) == 1:
            raise OperationalError("select", {}, Exception("asleep"))
        return nullcontext(session)

    stop = Clockwork(2)
    keep_warm(sessions, stop, lambda: failures.append(1))
    assert len(failures) == 1
    assert stop.waits == [shelves._RETRY_SECONDS, shelves._REFRESH_SECONDS]
    assert shelves._CATALOG.get("catalog") is not None
