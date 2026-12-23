"""Presets re-make a blend from the member's own shelf, within what they locked."""

from decimal import Decimal
from uuid import UUID

import pytest
from domain_fixtures import make_brand, make_collection_item, make_fragrance, make_user
from pydantic import ValidationError
from sqlalchemy.orm import Session

from scentiq_api.errors import ApiError
from scentiq_api.models import Fragrance, FragranceNote, Note, User, UserPreference
from scentiq_api.repositories.layering import LayeringRepository
from scentiq_api.schemas.layering import LayeringTuneRequest
from scentiq_api.services.layering import LayeringService

BOTTLES = {
    "Rose": ("pink-pepper", "rose", "patchouli"),
    "Sea": ("bergamot", "sea-notes", "white-musk"),
    "Tobacco": ("cardamom", "tobacco", "vanilla"),
    "Oud": ("saffron", "incense", "agarwood-oud"),
    "Candy": ("raspberry", "caramel", "vanilla"),
}


@pytest.fixture
def shelf(session: Session) -> tuple[User, dict[str, Fragrance]]:
    user = make_user(session, email="tune@example.test")
    brand = make_brand(session, name="Tune House")
    notes: dict[str, Note] = {}
    bottles = {}
    for name, slugs in BOTTLES.items():
        bottle = make_fragrance(session, brand=brand, name=name, seasons=("fall",))
        bottle.projection_level = "moderate"
        bottle.longevity_score = Decimal("6")
        for slug, stage in zip(slugs, ("top", "middle", "base"), strict=True):
            if slug not in notes:
                notes[slug] = Note(name=slug, slug=slug)
                session.add(notes[slug])
                session.flush()
            session.add(
                FragranceNote(
                    fragrance_id=bottle.id,
                    note_id=notes[slug].id,
                    stage=stage,
                    weight=Decimal("0.8"),
                )
            )
        make_collection_item(session, user=user, fragrance=bottle)
        bottles[name] = bottle
    session.flush()
    session.expire_all()
    return user, bottles


def ids(bottles: dict[str, Fragrance], *names: str) -> list[UUID]:
    return [bottles[name].id for name in names]


def names(result: object) -> list[str]:
    return [item.fragrance.name for item in result.suggestion.items]  # type: ignore[attr-defined]


def test_a_preset_keeps_the_first_bottle_and_swaps_the_other(
    session: Session, shelf: tuple[User, dict[str, Fragrance]]
) -> None:
    user, bottles = shelf
    service = LayeringService(LayeringRepository(session))
    result = service.tune_stack(user.id, ids(bottles, "Rose", "Oud"), goal="fresher")
    assert names(result) == ["Rose", "Sea"]
    assert [(swap.removed.name, swap.added.name) for swap in result.swaps] == [("Oud", "Sea")]
    analysis = result.suggestion.analysis
    assert analysis is not None and analysis.goal_effect is not None
    assert analysis.goal_effect.after_percent > analysis.goal_effect.before_percent
    changes = analysis.goal_effect.changes
    assert any(line.startswith("Sea replaces Oud, with ") for line in changes)
    span = f"{analysis.goal_effect.before_percent} to {analysis.goal_effect.after_percent}"
    assert any(span in line for line in result.suggestion.explanation.what_changes)
    assert result.best_swap is None


def test_a_locked_bottle_stays_in_its_place(
    session: Session, shelf: tuple[User, dict[str, Fragrance]]
) -> None:
    user, bottles = shelf
    service = LayeringService(LayeringRepository(session))
    result = service.tune_stack(
        user.id,
        ids(bottles, "Rose", "Oud"),
        locked_ids=ids(bottles, "Oud"),
        goal="sweeter",
    )
    assert names(result)[1] == "Oud"
    assert names(result)[0] != "Rose"


def test_everything_locked_changes_sprays_and_suggests_one_swap(
    session: Session, shelf: tuple[User, dict[str, Fragrance]]
) -> None:
    user, bottles = shelf
    service = LayeringService(LayeringRepository(session))
    pair = ids(bottles, "Rose", "Oud")
    result = service.tune_stack(user.id, pair, locked_ids=pair, goal="fresher")
    assert names(result) == ["Rose", "Oud"]
    assert result.swaps == [] and result.alternatives == []
    assert result.best_swap is not None
    assert (result.best_swap.removed.name, result.best_swap.added.name) == ("Oud", "Sea")
    assert result.best_swap.score_percent > result.suggestion.score_percent


def test_three_bottles_stay_three_and_alternatives_are_different_blends(
    session: Session, shelf: tuple[User, dict[str, Fragrance]]
) -> None:
    user, bottles = shelf
    service = LayeringService(LayeringRepository(session))
    result = service.tune_stack(user.id, ids(bottles, "Rose", "Sea", "Oud"), goal="warmer")
    assert len(result.suggestion.items) == 3 and names(result)[0] == "Rose"
    sets = [{i.fragrance.id for i in stack.items} for stack in result.alternatives]
    assert {i.fragrance.id for i in result.suggestion.items} not in sets
    assert all(bottles["Rose"].id in found for found in sets)


def test_an_already_right_blend_is_left_alone(
    session: Session, shelf: tuple[User, dict[str, Fragrance]]
) -> None:
    user, bottles = shelf
    service = LayeringService(LayeringRepository(session))
    first = service.tune_stack(user.id, ids(bottles, "Rose", "Oud"), goal="fresher")
    again = service.tune_stack(
        user.id, [item.fragrance.id for item in first.suggestion.items], goal="fresher"
    )
    assert again.swaps == [] and names(again) == names(first)


def test_excluded_and_unowned_bottles_are_never_brought_in(
    session: Session, shelf: tuple[User, dict[str, Fragrance]]
) -> None:
    user, bottles = shelf
    session.add(UserPreference(user_id=user.id, excluded_fragrance_ids=[str(bottles["Sea"].id)]))
    session.flush()
    service = LayeringService(LayeringRepository(session))
    result = service.tune_stack(user.id, ids(bottles, "Rose", "Oud"), goal="fresher")
    assert "Sea" not in names(result)
    other = make_user(session, email="other-tune@example.test")
    with pytest.raises(ApiError):
        service.tune_stack(other.id, ids(bottles, "Rose", "Oud"))


def test_only_bottles_in_the_blend_can_be_locked(shelf: tuple[User, dict[str, Fragrance]]) -> None:
    _, bottles = shelf
    with pytest.raises(ValidationError, match="Lock only"):
        LayeringTuneRequest(
            fragrance_ids=ids(bottles, "Rose", "Oud"), locked_ids=ids(bottles, "Sea")
        )


def test_the_explanation_uses_the_blend_it_describes(
    session: Session, shelf: tuple[User, dict[str, Fragrance]]
) -> None:
    user, bottles = shelf
    service = LayeringService(LayeringRepository(session))
    result = service.evaluate_stack(user.id, ids(bottles, "Tobacco", "Sea"))
    analysis = result.analysis
    assert analysis is not None
    assert sum(share.percent for share in analysis.shares) in range(99, 102)
    assert "water notes" in analysis.shares[1].only_here
    assert [phase.phase for phase in analysis.timeline] == ["opening", "heart", "drydown"]
    # Tobacco and water notes rarely share a formula, and the member is told so.
    assert {"tobacco", "water notes"} in [{link.first, link.second} for link in analysis.clashes]
    assert any("rarer together" in line for line in result.explanation.watch_out_for)
    assert analysis.confidence.percent == 80 and analysis.confidence.missing == []
