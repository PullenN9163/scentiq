"""How many database round trips Today's plan and the week plan make.

Every round trip costs real time on the live system (the database is a region away), so the
plan generators are held to a statement budget. The counts come from a realistic collection:
twenty-five owned fragrances with accords, seasons and occasions, plus wear history.
"""

import re
from collections import Counter
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime

from domain_fixtures import make_brand, make_collection_item, make_fragrance, make_user, make_wear
from sqlalchemy import event
from sqlalchemy.orm import Session

from scentiq_api.models import UserPreference
from scentiq_api.services.wear_recommendations import WearRecommendationService

NOW = datetime(2026, 11, 20, 9, 30, tzinfo=UTC)


def _build_member(session: Session) -> object:
    user = make_user(session, email="budget@example.test")
    brand = make_brand(session, name="Budget House")
    items = []
    for index in range(25):
        fragrance = make_fragrance(
            session,
            brand=brand,
            name=f"Scent {index:02d}",
            accords=("woody", "fresh", "amber"),
            seasons=("fall", "winter") if index % 2 else ("spring", "summer"),
            occasions=("work", "casual"),
        )
        fragrance.olfactory_family = ("woody", "citrus", "floral", "amber", "aromatic")[index % 5]
        items.append(
            make_collection_item(session, user=user, fragrance=fragrance, user_rating=3 + index % 3)
        )
    for index, item in enumerate(items[:8]):
        make_wear(session, user=user, item=item, days_ago=2 + index * 3)
    session.add(UserPreference(user_id=user.id, timezone="UTC", maximum_sprays=3))
    session.flush()
    session.commit()
    return user


@contextmanager
def count_statements(session: Session) -> Iterator[Counter[str]]:
    counts: Counter[str] = Counter()
    engine = session.get_bind()

    def record(_conn: object, _cursor: object, statement: str, *_rest: object) -> None:
        match = re.search(r"\b(?:FROM|INTO|UPDATE)\s+\"?(\w+)\"?", statement, re.IGNORECASE)
        label = (statement.split()[0].upper() + " " + (match.group(1) if match else "")).strip()
        counts[label] += 1

    event.listen(engine, "before_cursor_execute", record)
    try:
        yield counts
    finally:
        event.remove(engine, "before_cursor_execute", record)


def _report(title: str, counts: Counter[str]) -> None:
    total = sum(counts.values())
    top = ", ".join(f"{name} x{n}" for name, n in counts.most_common(8))
    print(f"\n{title}: {total} statements; most frequent: {top}")


def test_today_and_week_plans_stay_within_a_statement_budget(session: Session) -> None:
    user = _build_member(session)
    service = WearRecommendationService(session, clock=lambda: NOW)

    with count_statements(session) as today_counts:
        first_plan = service.today(user.id)  # type: ignore[attr-defined]
        session.commit()
    _report("today (first generation)", today_counts)

    with count_statements(session) as repeat_counts:
        repeat_plan = WearRecommendationService(session, clock=lambda: NOW).today(user.id)  # type: ignore[attr-defined]
        session.commit()
    _report("today (repeat, reused)", repeat_counts)
    assert repeat_plan == first_plan
    for counts in (today_counts, repeat_counts):
        assert counts["SELECT recommendation_candidates"] == 0

    with count_statements(session) as week_counts:
        initial_week = WearRecommendationService(session, clock=lambda: NOW).week(user.id)  # type: ignore[attr-defined]
        session.commit()
    _report("week (first generation)", week_counts)

    with count_statements(session) as week_repeat:
        reused_week = WearRecommendationService(session, clock=lambda: NOW).week(user.id)  # type: ignore[attr-defined]
        session.commit()
    _report("week (repeat, reused)", week_repeat)
    assert reused_week == initial_week

    # Budgets sit a little above the measured counts (24, 19, 37 and 25). Raising one should
    # be a deliberate decision: each statement is a round trip to a database a region away.
    assert sum(today_counts.values()) <= 26
    assert sum(repeat_counts.values()) <= 21
    assert sum(week_counts.values()) <= 39
    assert sum(week_repeat.values()) <= 27
    for counts in (week_counts, week_repeat):
        assert counts["SELECT recommendation_candidates"] == 0
        assert counts["SELECT wear_logs"] == 1
        assert counts["SELECT weather_snapshots"] <= 1
        assert counts["SELECT recommendation_choices"] == 0
    # Neither feedback nor decision lookups should scale with the number of days.
    for table in ("recommendation_feedback", "recommendation_decisions"):
        assert week_counts[f"SELECT {table}"] == today_counts[f"SELECT {table}"]
        assert week_repeat[f"SELECT {table}"] == repeat_counts[f"SELECT {table}"]


def test_warming_after_today_leaves_the_week_plan_ready(session: Session) -> None:
    from collections.abc import Generator

    from scentiq_api.api.v1 import wear_recommendations as router
    from scentiq_api.repositories import HybridJobRepository

    user = _build_member(session)

    def sessions() -> Generator[Session]:
        yield session

    router._warm_week(sessions, user.id)  # type: ignore[attr-defined]

    version = HybridJobRepository(session).wear_cache_version(user.id)  # type: ignore[attr-defined]
    assert router._WEEK_CACHE.get(router._plan_key(user.id, version)) is not None  # type: ignore[attr-defined]
    assert user.id not in router._WARMING  # type: ignore[attr-defined]
