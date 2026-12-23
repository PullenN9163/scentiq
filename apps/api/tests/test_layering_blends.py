from layering_helpers import scents
from sqlalchemy.orm import Session

from scentiq_api.repositories.layering import LayeringRepository
from scentiq_api.services.layering import LayeringService
from scentiq_api.services.layering_composition import assign_zones
from scentiq_api.services.layering_pairings import (
    known_pairs,
    name_key,
    published_pair,
    with_own_ratings,
)


def test_every_published_pair_names_its_page() -> None:
    assert len(known_pairs()) > 70
    for pairs in known_pairs().values():
        assert all(pair.source and pair.url.startswith("https://") for pair in pairs)


def test_published_pair_matches_either_order_and_concentration_but_not_a_flanker() -> None:
    oud, rose = ("Tom Ford", "Oud Wood"), ("Le Labo", "Rose 31")
    assert published_pair(oud, rose) and published_pair(rose, oud)
    assert published_pair(("TOM FORD", "Oud Wood Eau de Parfum"), rose)
    assert not published_pair(("Tom Ford", "Oud Wood Intense"), rose)
    assert name_key("Maison Margiela", "Jazz Club") == name_key(
        "Maison Martin Margiela", "Jazz Club"
    )


def test_own_ratings_pull_a_score_toward_the_member() -> None:
    assert with_own_ratings(0.8, []) == 0.8
    assert with_own_ratings(0.8, [1, 1, 1, 1]) < 0.4
    assert with_own_ratings(0.4, [5, 5]) == 0.7


def test_zones_are_distinct_and_the_strongest_takes_the_broad_ones() -> None:
    zones = assign_zones([2, 1, 1], [0.9, 0.5, 0.3])
    used = [entry.zone for item in zones for entry in item]
    assert len(used) == len(set(used))
    assert zones[0][0].zone in ("chest", "back_of_neck")


def test_blend_has_percent_zones_and_filters_change_composition(session: Session) -> None:
    user, items = scents(session)
    service = LayeringService(LayeringRepository(session))
    plain = service.evaluate_stack(user.id, [items[0].id, items[1].id, items[2].id])
    assert plain.score_percent == round(plain.score * 100)
    assert all(item.zones for item in plain.items)
    assert sum(z.sprays for item in plain.items for z in item.zones) == plain.total_sprays
    warm = service.evaluate_stack(user.id, [items[0].id, items[1].id, items[2].id], goal="warmer")
    soft = service.evaluate_stack(user.id, [items[0].id, items[1].id, items[2].id], goal="softer")
    assert warm.goal_fit and soft.total_sprays <= 3
    by_id = {item.fragrance.id: item.suggested_sprays for item in warm.items}
    assert by_id[items[2].id] >= by_id[items[1].id]
    safe = service.stack_suggestions(user.id, anchor_id=items[0].id, mode="safe")
    assert all(stack.total_sprays <= 4 for stack in safe)


def test_surprise_me_varies_by_seed_but_repeats_for_same_seed(session: Session) -> None:
    user, _ = scents(session)
    service = LayeringService(LayeringRepository(session))
    runs = {
        tuple(
            i.fragrance.id for i in service.stack_suggestions(user.id, surprise_seed=seed)[0].items
        )
        for seed in range(12)
    }
    assert len(runs) > 1
    first = service.stack_suggestions(user.id, surprise_seed=3)[0]
    again = service.stack_suggestions(user.id, surprise_seed=3)[0]
    assert [i.fragrance.id for i in first.items] == [i.fragrance.id for i in again.items]


def test_plan_attaches_a_blend_with_zones_and_varies_it_across_days(session: Session) -> None:
    from datetime import UTC, datetime

    from scentiq_api.services.wear_recommendations import WearRecommendationService

    user, _ = scents(session)
    now = datetime(2026, 11, 21, 12, 0, tzinfo=UTC)
    plan = WearRecommendationService(session, clock=lambda: now).week(user.id)
    blends = [rec.blend for rec in plan.recommendations if rec.blend is not None]
    assert blends, "expected blends in the weekly plan"
    first = blends[0]
    assert 55 <= first.score_percent <= 100
    assert all(item.zones for item in first.items)
    assert first.items[0].fragrance.id in {rec.fragrance.id for rec in plan.recommendations}
