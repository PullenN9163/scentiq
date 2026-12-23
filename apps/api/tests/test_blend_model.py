"""The blend arithmetic: scent profiles, presets, search and calibrated scores."""

import random

import pytest

from scentiq_api.services import blend_model as model
from scentiq_api.services.scent_facets import ACCORDS, FACETS, build_profile, note_facets

FRESH = [("bergamot", "top", 1.0), ("sea-notes", "middle", 0.8), ("musk", "base", 0.4)]
WARM = [("cardamom", "top", 0.5), ("tobacco", "middle", 1.0), ("vanilla", "base", 1.0)]
DARK = [("saffron", "top", 0.5), ("incense", "middle", 0.8), ("agarwood-oud", "base", 1.0)]
ROSE = [("pink-pepper", "top", 0.4), ("rose", "middle", 1.0), ("patchouli", "base", 0.8)]
SWEET = [("raspberry", "top", 0.8), ("caramel", "middle", 1.0), ("vanilla", "base", 0.7)]


def scent(name: str, notes: list[tuple[str, str, float]], **facts: float) -> model.Scent:
    return model.make_scent(name, build_profile(notes, []), projection=0.55, **facts)


SHELF = [
    scent(name, notes)
    for name, notes in (
        ("fresh", FRESH),
        ("warm", WARM),
        ("dark", DARK),
        ("rose", ROSE),
        ("sweet", SWEET),
    )
]


def test_every_mapping_uses_a_real_facet_and_complete_shares() -> None:
    for shares in ACCORDS.values():
        assert shares.keys() <= FACETS.keys()
        assert sum(shares.values()) == pytest.approx(1)
    for facet in FACETS.values():
        assert sum(facet.phases) == pytest.approx(1)


@pytest.mark.parametrize(
    ("slug", "facet"),
    [
        ("calabrian-bergamot", "citrus"),
        ("orange-blossom", "white_floral"),
        ("cotton-candy", "sugar"),
        ("rose-water", "rose"),
        ("violet-leaf", "green"),
        ("agarwood-oud", "oud"),
    ],
)
def test_notes_map_to_what_they_smell_of(slug: str, facet: str) -> None:
    assert max(note_facets(slug), key=lambda row: row[1])[0] == facet


def test_unknown_notes_leave_an_empty_profile() -> None:
    profile = build_profile([("oily-notes", "top", 1.0)], [])
    assert not profile.known


def test_a_profile_moves_from_top_notes_to_base_notes() -> None:
    opening, _, drydown = build_profile(WARM, []).phases
    assert opening["fresh_spice"] > drydown["fresh_spice"]
    assert drydown["vanilla"] > opening["vanilla"]


@pytest.mark.parametrize(
    ("goal", "partner"),
    [("fresher", "fresh"), ("darker", "dark"), ("sweeter", "sweet"), ("summer", "fresh")],
)
def test_a_preset_chooses_the_bottle_that_serves_it(goal: str, partner: str) -> None:
    best = model.search([SHELF[3]], SHELF, 2, mode="balanced", goal=goal)[0]
    assert best.scents[1].key == partner


@pytest.mark.parametrize("goal", model.SCENT_GOALS)
def test_a_preset_never_moves_a_fixed_blend_the_wrong_way(goal: str) -> None:
    facts = model.knowledge()
    for first in SHELF:
        for second in SHELF:
            if first is second:
                continue
            plain = model.score_blend([first, second])
            tuned = model.score_blend([first, second], goal=goal)
            before = model.goal_fit(plain.scents, plain.sprays, plain.shares, goal, facts)
            assert (tuned.goal_fit or 0) >= before - 0.02


def test_sprays_respect_the_ceiling_and_give_every_scent_one() -> None:
    for goal in (None, *model.GOALS):
        for maximum in (3, 4, 6):
            blend = model.score_blend(SHELF[:3], goal=goal, maximum=maximum)
            assert min(blend.sprays) >= 1
            assert sum(blend.sprays) <= maximum


def test_strength_presets_change_how_far_a_blend_carries() -> None:
    def carries(goal: str) -> float:
        blend = model.score_blend(SHELF[:2], goal=goal)
        return model.presence(blend.scents, blend.sprays)

    assert carries("more_projection") > carries("more_intimate")


def test_modes_reward_different_things() -> None:
    close = model.Fit(harmony=0.8, likeness=0.9, wear=0.9, balance=1, copies=0, overload=0)
    apart = model.Fit(harmony=0.3, likeness=0.1, wear=0.9, balance=1, copies=0, overload=0)
    assert model.compatibility(close, "safe") > model.compatibility(apart, "safe")
    assert model.compatibility(apart, "contrast") > model.compatibility(close, "contrast")
    assert model.compatibility(apart, "experimental") > model.compatibility(close, "experimental")


def test_unknown_scents_score_as_typical_rather_than_good() -> None:
    blank = model.make_scent("blank", build_profile([], []))
    blend = model.score_blend([SHELF[0], blank])
    assert blend.fit.harmony == blend.fit.likeness == 0.5


def test_percentile_runs_from_zero_to_one() -> None:
    table = (0.0, 1.0, 3.0)
    assert [model.percentile(value, table) for value in (-1, 0.5, 1, 2, 9)] == [
        0,
        0.25,
        0.5,
        0.75,
        1,
    ]


def test_every_setting_has_a_calibration_table() -> None:
    tables = model.knowledge().quantiles
    for size in (2, 3):
        for mode in model.MODES:
            for goal in (None, *model.GOALS):
                table = tables[model.score_table(size, mode, goal)]
                assert list(table) == sorted(table)


def test_search_for_three_keeps_the_fixed_scent_and_is_repeatable() -> None:
    shuffled = SHELF[:]
    random.Random(4).shuffle(shuffled)
    first = model.search([SHELF[0]], SHELF, 3, mode="balanced", goal="warmer")
    again = model.search([SHELF[0]], shuffled, 3, mode="balanced", goal="warmer")
    assert all(blend.scents[0].key == "fresh" for blend in first)
    assert {s.key for s in first[0].scents} == {s.key for s in again[0].scents}
    with pytest.raises(ValueError, match="open places"):
        model.search(SHELF[:2], SHELF, 2, mode="balanced", goal=None)
