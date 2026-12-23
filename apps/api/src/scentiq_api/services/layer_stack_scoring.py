"""Turn owned fragrances into scored blends, and explain each score with the numbers it used.

The arithmetic lives in ``blend_model``. This module reads fragrances, adds the member's own taste
and published recommendations, and writes the result in plain words.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from functools import lru_cache
from itertools import combinations, permutations
from math import exp
from statistics import mean
from typing import Literal
from uuid import UUID

from scentiq_api.models.catalog import Fragrance
from scentiq_api.schemas.layering import (
    BlendAnalysis,
    BlendConfidence,
    BlendGoalEffect,
    BlendLink,
    BlendMeasure,
    BlendPhase,
    BlendShare,
    BlendSource,
    BlendTrait,
    LayeringExplanation,
    LayeringGoal,
    LayeringMode,
    LayeringRole,
    LayeringScoreComponents,
    LayeringStackItem,
    LayeringStackSuggestion,
)
from scentiq_api.services import blend_model as model
from scentiq_api.services.blend_model import PROJECTION, Blend, Scent, Vector
from scentiq_api.services.fragrances import to_fragrance_summary
from scentiq_api.services.layering_composition import assign_zones
from scentiq_api.services.layering_pairings import (
    PAIR_LIFT,
    KnownPair,
    published_pair,
    with_own_ratings,
)
from scentiq_api.services.scent_facets import FACETS, ScentProfile, build_profile

LAYERING_ALGORITHM_VERSION = "layering-v5"
AUTO_COLLECTION_LIMIT = 200
SEASONS = ("spring", "summer", "fall", "winter")
GOAL_NAMES: dict[str, str] = {
    "fresher": "fresher",
    "warmer": "warmer",
    "sweeter": "sweeter",
    "darker": "darker",
    "cleaner": "cleaner",
    "softer": "softer",
    "more_projection": "stronger",
    "more_intimate": "closer to the skin",
    "daytime": "more daytime",
    "evening": "more evening",
    "spring": "more spring",
    "summer": "more summer",
    "fall": "more fall",
    "winter": "more winter",
}
# A facet below this share is not something a wearer would name.
NOTICEABLE = 0.06
# Taste moves a score by at most this much. It breaks ties; it does not decide the blend.
TASTE_LIMIT = 0.08
FULL_EVIDENCE = 0.65

Performance = dict[UUID, tuple[str | None, float | None]]


@dataclass(frozen=True)
class Bottle:
    """An owned fragrance and its place in the model."""

    item: Fragrance
    scent: Scent
    taste: float
    coverage: float


@lru_cache(maxsize=4096)
def _profile(
    notes: tuple[tuple[str, str, float | None], ...],
    accords: tuple[tuple[str, float], ...],
    family: str | None,
) -> ScentProfile:
    return build_profile(notes, accords, rarity=model.knowledge().rarity, family=family)


def projection(item: Fragrance) -> float | None:
    if item.projection_level:
        return PROJECTION.get(item.projection_level)
    if item.community and item.community.sillage_average is not None:
        return min(1, float(item.community.sillage_average) / 4)
    return None


def to_bottle(
    item: Fragrance,
    affinity: dict[UUID, float] | None = None,
    performance: Performance | None = None,
) -> Bottle:
    """The member's own strength and longevity for a bottle replace the catalog's."""
    own_projection, own_longevity = (performance or {}).get(item.id, (None, None))
    carries = PROJECTION.get(own_projection) if own_projection else projection(item)
    lasts = own_longevity
    if lasts is None and item.longevity_score is not None:
        lasts = float(item.longevity_score)
    weights = {link.season: float(link.weight) for link in item.seasons}
    scent = model.make_scent(
        str(item.id),
        _profile(
            tuple(
                sorted(
                    (
                        link.note.slug,
                        link.stage,
                        None if link.weight is None else float(link.weight),
                    )
                    for link in item.note_links
                )
            ),
            tuple(sorted((link.accord.slug, float(link.weight)) for link in item.accord_links)),
            item.olfactory_family,
        ),
        projection=carries,
        longevity=lasts,
        seasons=[weights.get(season, 0.0) for season in SEASONS] if weights else None,
    )
    return Bottle(
        item=item,
        scent=scent,
        taste=(affinity or {}).get(item.id, 0.5),
        coverage=mean(
            (
                bool(item.note_links),
                bool(item.accord_links),
                bool(weights),
                carries is not None,
                lasts is not None,
            )
        ),
    )


def supported_goals(items: list[Fragrance]) -> list[LayeringGoal]:
    """Goals the recorded information can steer. Strength goals need a recorded strength."""
    goals: list[LayeringGoal] = []
    if any(item.note_links or item.accord_links or item.olfactory_family for item in items):
        goals += ["fresher", "warmer", "sweeter", "darker", "cleaner", "daytime", "evening"]
    if any(projection(item) is not None for item in items):
        goals += ["softer", "more_projection", "more_intimate"]
    if goals:
        goals += ["spring", "summer", "fall", "winter"]
    return goals


def recommendations(bottles: Sequence[Bottle]) -> list[tuple[Bottle, Bottle, KnownPair]]:
    return [
        (first, second, pair)
        for first, second in combinations(bottles, 2)
        for pair in published_pair(
            (first.item.brand.name, first.item.name), (second.item.brand.name, second.item.name)
        )
    ]


def final_score(blend: Blend, bottles: Sequence[Bottle], ratings: list[int] | None = None) -> float:
    """The model's score, then recommendations, taste and the member's own ratings."""
    score = blend.score
    published = recommendations(bottles)
    if published:
        share = len({(a.scent.key, b.scent.key) for a, b, _ in published}) / (
            len(bottles) * (len(bottles) - 1) / 2
        )
        score += (1 - score) * share * max(PAIR_LIFT[pair.kind] for *_, pair in published)
    taste = mean(bottle.taste for bottle in bottles) - 0.5
    score += max(-TASTE_LIMIT, min(TASTE_LIMIT, 0.2 * taste))
    # With little recorded information the honest answer is close to "typical".
    known = min(1.0, mean(bottle.coverage for bottle in bottles) / FULL_EVIDENCE)
    score = 0.5 + (score - 0.5) * known
    # Nothing here is certain, so no blend is called perfect or hopeless.
    return with_own_ratings(max(0.01, min(0.99, score)), ratings or [])


def score_stack(
    bottles: Sequence[Bottle],
    *,
    mode: LayeringMode = "balanced",
    goal: LayeringGoal | None = None,
    maximum_sprays: int | None = None,
    ratings: list[int] | None = None,
) -> LayeringStackSuggestion:
    if len(bottles) not in (2, 3) or len({bottle.item.id for bottle in bottles}) != len(bottles):
        raise ValueError("A stack needs two or three distinct fragrances")
    if maximum_sprays is not None and maximum_sprays < len(bottles):
        raise ValueError("Spray ceiling cannot support this many fragrances")
    blend = model.score_blend(
        [bottle.scent for bottle in bottles], mode=mode, goal=goal, maximum=maximum_sprays
    )
    return describe(blend, bottles, mode=mode, goal=goal, maximum=maximum_sprays, ratings=ratings)


def _percent(value: float) -> int:
    return round(100 * value)


def _listed(words: Sequence[str]) -> str:
    if len(words) < 2:
        return "".join(words)
    return ", ".join(words[:-1]) + " and " + words[-1]


def _count(number: int, word: str) -> str:
    return f"{number} {word}{'' if number == 1 else 's'}"


def _strongest(vector: Vector, limit: int, floor: float = NOTICEABLE) -> list[tuple[str, float]]:
    ranked = sorted(zip(model.FACET_KEYS, vector, strict=True), key=lambda row: (-row[1], row[0]))
    return [(facet, share) for facet, share in ranked[:limit] if share >= floor]


def _links(bottles: Sequence[Bottle]) -> tuple[list[BlendLink], list[BlendLink]]:
    """What ties the scents together, and what perfumers rarely combine."""
    affinity, keys = model.knowledge().affinity, model.FACET_KEYS
    ties: list[tuple[float, BlendLink]] = []
    clashes: list[tuple[float, BlendLink]] = []
    for first, second in combinations(bottles, 2):
        a, b = first.scent.vector, second.scent.vector
        names = {"first_name": first.item.name, "second_name": second.item.name}
        for index, facet in enumerate(keys):
            both = min(a[index], b[index])
            if both >= NOTICEABLE:
                label = FACETS[facet].label
                ties.append((both, BlendLink(kind="shared", first=label, second=label, **names)))
        for one, two in permutations(range(len(keys)), 2):
            lift = affinity[one][two]
            if min(a[one], b[two]) < NOTICEABLE or abs(lift) < 0.25:
                continue
            link = {"first": FACETS[keys[one]].label, "second": FACETS[keys[two]].label, **names}
            if lift > 0:
                ties.append(
                    (
                        a[one] * b[two] * lift * 4,
                        BlendLink(kind="paired", ratio=round(exp(lift), 1), **link),
                    )
                )
            elif lift <= -0.5:
                clashes.append(
                    (
                        -a[one] * b[two] * lift,
                        BlendLink(kind="clash", ratio=round(exp(-lift), 1), **link),
                    )
                )
    return _best_links(ties, 4), _best_links(clashes, 2)


def _best_links(found: list[tuple[float, BlendLink]], limit: int) -> list[BlendLink]:
    found.sort(key=lambda row: (-row[0], row[1].first, row[1].second))
    kept: list[BlendLink] = []
    for _, link in found:
        pair = {link.first, link.second}
        if all({other.first, other.second} != pair for other in kept):
            kept.append(link)
    return kept[:limit]


def _link_sentence(link: BlendLink) -> str:
    if link.kind == "shared":
        return f"{link.first_name} and {link.second_name} both carry {link.first}."
    if link.kind == "paired":
        return (
            f"{link.first_name} brings {link.first} and {link.second_name} brings {link.second}. "
            f"Perfumers combine these {link.ratio:g} times as often as chance."
        )
    return (
        f"{link.first.capitalize()} in {link.first_name} and {link.second} in {link.second_name} "
        f"are {link.ratio:g} times rarer together than chance."
    )


def _timeline(bottles: Sequence[Bottle], shares: Vector) -> list[BlendPhase]:
    names: tuple[Literal["opening", "heart", "drydown"], ...] = ("opening", "heart", "drydown")
    phases = []
    for index, phase in enumerate(names):
        # Scents that fade early count for less later on.
        weights = [
            share * ((bottle.scent.longevity or 5) / 10) ** (0.5 * index)
            for share, bottle in zip(shares, bottles, strict=True)
        ]
        vector = model.mix([bottle.scent.phases[index] for bottle in bottles], weights)
        phases.append(
            BlendPhase(
                phase=phase,
                traits=[
                    BlendTrait(label=FACETS[facet].label, percent=_percent(share))
                    for facet, share in _strongest(vector, 3)
                ],
            )
        )
    return phases


def _shares(bottles: Sequence[Bottle], shares: Vector) -> list[BlendShare]:
    result = []
    for index, bottle in enumerate(bottles):
        others = [other.scent.vector for n, other in enumerate(bottles) if n != index]
        top = _strongest(bottle.scent.vector, 6)
        only = [
            facet
            for facet, share in top
            if max(vector[model.FACET_KEYS.index(facet)] for vector in others) < share / 3
        ]
        result.append(
            BlendShare(
                fragrance_id=bottle.item.id,
                name=bottle.item.name,
                percent=_percent(shares[index]),
                brings=[FACETS[facet].label for facet, _ in top[:4]],
                only_here=[FACETS[facet].label for facet in only[:3]],
            )
        )
    return result


def _goal_effect(
    blend: Blend,
    bottles: Sequence[Bottle],
    mode: str,
    goal: LayeringGoal,
    maximum: int | None,
    earlier: Sequence[Bottle] | None,
) -> BlendGoalEffect:
    """The blend before the preset, with its earlier bottles and plain sprays, and after."""
    facts = model.knowledge()
    earlier = earlier or bottles
    scents = [bottle.scent for bottle in earlier]
    plain = model.choose_sprays(scents, mode, None, maximum, facts)
    before = model.goal_fit(scents, plain, model.intensity_shares(scents, plain), goal, facts)
    changes = []
    for old, new, old_sprays, sprays in zip(earlier, bottles, plain, blend.sprays, strict=True):
        if old.scent.key != new.scent.key:
            changes.append(
                f"{new.item.name} replaces {old.item.name}, with {_count(sprays, 'spray')}."
            )
        elif old_sprays != sprays:
            changes.append(f"{new.item.name}: {_count(sprays, 'spray')} instead of {old_sprays}.")
    return BlendGoalEffect(
        goal=goal,
        before_percent=_percent(before),
        after_percent=_percent(blend.goal_fit or 0),
        changes=changes,
    )


def _measures(blend: Blend, known: bool) -> list[BlendMeasure]:
    value = blend.fit
    seasons = all(scent.seasons for scent in blend.scents)
    strengths = all(scent.projection is not None for scent in blend.scents)
    rows = [
        (
            "harmony",
            "Fits together",
            value.harmony,
            known,
            "How often perfumers combine these kinds of scent, ranked against random pairs.",
        ),
        (
            "likeness",
            "In common",
            value.likeness,
            known,
            "How much the scents share, ranked against random pairs.",
        ),
        (
            "wear",
            "Same seasons",
            value.wear,
            seasons,
            "How closely the seasons people wear them in agree.",
        ),
        (
            "balance",
            "Even strength",
            value.balance,
            strengths,
            "Whether one scent is likely to drown out the other.",
        ),
    ]
    measures = [
        BlendMeasure(key=key, label=label, percent=_percent(number), detail=text)
        for key, label, number, recorded, text in rows
        if recorded
    ]
    if blend.goal_fit is not None:
        measures.append(
            BlendMeasure(
                key="goal",
                label="Matches your preset",
                percent=_percent(blend.goal_fit),
                detail="How far the blend leans your way, ranked against the catalog.",
            )
        )
    return measures


def _missing(bottles: Sequence[Bottle]) -> list[str]:
    gaps = []
    for bottle in bottles:
        missing = [
            word
            for word, present in (
                ("notes", bottle.item.note_links or bottle.item.accord_links),
                ("seasons", bottle.scent.seasons),
                ("strength", bottle.scent.projection is not None),
                ("longevity", bottle.scent.longevity is not None),
            )
            if not present
        ]
        if missing:
            gaps.append(f"{bottle.item.name} has no recorded {_listed(missing)}.")
    return gaps


def describe(
    blend: Blend,
    bottles: Sequence[Bottle],
    *,
    mode: LayeringMode,
    goal: LayeringGoal | None,
    maximum: int | None = None,
    ratings: list[int] | None = None,
    earlier: Sequence[Bottle] | None = None,
) -> LayeringStackSuggestion:
    """The full answer for one blend. Every sentence comes from a number the score used.

    ``earlier`` is the blend a preset started from, when it swapped bottles.
    """
    names = [bottle.item.name for bottle in bottles]
    score = round(final_score(blend, bottles, ratings), 4)
    coverage = mean(bottle.coverage for bottle in bottles)
    known = all(bottle.scent.known for bottle in bottles)
    ties, clashes = _links(bottles)
    timeline = _timeline(bottles, blend.shares)
    shares = _shares(bottles, blend.shares)
    published = recommendations(bottles)
    effect = _goal_effect(blend, bottles, mode, goal, maximum, earlier) if goal else None

    warnings = [_link_sentence(link) for link in clashes]
    if blend.fit.overload > 0:
        warnings.append("Several strong scents may compete, so start with fewer sprays.")
    if blend.fit.copies > 0:
        warnings.append("These scents are nearly the same, so layering them changes little.")
    if coverage < FULL_EVIDENCE:
        warnings.append("Limited evidence: some of the recorded information is missing.")

    why = [
        f"{pair.source} recommends {first.item.name} with {second.item.name}."
        if pair.kind != "community"
        else f"A {pair.source} member reported liking {first.item.name} with {second.item.name}."
        for first, second, pair in published
    ]
    why += [_link_sentence(link) for link in ties[:3]]
    if not why:
        why = [
            f"Nothing recorded connects {_listed(names)}, so this blend is less predictable."
            if known
            else f"There is too little recorded about {_listed(names)} to say why they fit."
        ]
    changes = [
        f"{share.name} adds {_listed(share.only_here)}." for share in shares[1:] if share.only_here
    ]
    traits = [phase.traits[0].label for phase in timeline if phase.traits]
    if len(traits) == 3:
        changes.append(
            f"It opens on {traits[0]}, moves to {traits[1]} and dries down to {traits[2]}."
            if len(set(traits)) == 3
            else f"It opens on {traits[0]} and dries down to {traits[2]}."
            if traits[0] != traits[2]
            else f"It stays on {traits[0]} from start to finish."
        )
    if effect:
        moved = effect.after_percent - effect.before_percent
        if moved > 0:
            changes.append(
                f"The preset makes it {GOAL_NAMES[effect.goal]}: up from {effect.before_percent} "
                f"to {effect.after_percent} out of 100."
            )
    if not changes:
        changes = [f"{_listed(names[1:])} adds more of the same character."]

    effects = list(effect.changes) if effect else []
    if mode == "safe":
        effects.append("Safe keeps it to 4 sprays or fewer.")

    bridge = 1
    if len(bottles) == 3:
        likeness = {
            index: model.pair_raw(bottles[0].scent, bottles[index].scent)[1] for index in (1, 2)
        }
        bridge = max((1, 2), key=lambda index: likeness[index])
    roles: list[LayeringRole] = ["anchor", *(["accent"] * (len(bottles) - 1))]  # type: ignore[list-item]
    if len(bottles) == 3:
        roles[bridge] = "bridge"
    order = sorted(
        range(len(bottles)),
        key=lambda index: (
            -bottles[index].scent.strength,
            -(bottles[index].scent.longevity or 5),
            index,
        ),
    )
    zones = assign_zones(list(blend.sprays), [bottle.scent.strength for bottle in bottles])

    label: Literal["limited", "partial", "strong"] = (
        "strong" if coverage >= 0.85 else "partial" if coverage >= FULL_EVIDENCE else "limited"
    )
    summary: Literal[
        "Lots of information", "Some information missing", "Little information available"
    ] = (
        "Lots of information"
        if label == "strong"
        else "Some information missing"
        if label == "partial"
        else "Little information available"
    )
    notes = [{link.note.slug for link in bottle.item.note_links} for bottle in bottles]
    accords = [{link.accord.slug for link in bottle.item.accord_links} for bottle in bottles]
    seasons = [{link.season for link in bottle.item.seasons} for bottle in bottles]
    lasting = [b.scent.longevity / 10 for b in bottles if b.scent.longevity is not None]
    whole = model.mix([bottle.scent.vector for bottle in bottles], blend.shares)
    reasons = [*why, *changes]
    return LayeringStackSuggestion(
        items=[
            LayeringStackItem(
                fragrance=to_fragrance_summary(bottle.item),
                role=roles[index],
                application_order=order.index(index) + 1,
                suggested_sprays=blend.sprays[index],
                zones=zones[index],
            )
            for index, bottle in enumerate(bottles)
        ],
        mode=mode,
        goal=goal,
        score=score,
        score_percent=_percent(score),
        goal_fit=round(blend.goal_fit, 4) if blend.goal_fit is not None else None,
        score_components=LayeringScoreComponents(
            bridge=round(blend.fit.likeness, 4),
            complement=round(1 - blend.fit.likeness, 4),
            season_context=round(blend.fit.wear, 4),
            projection_balance=round(blend.fit.balance, 4),
            longevity_balance=round(1 - (max(lasting) - min(lasting)), 4)
            if len(lasting) > 1
            else 0.5,
            novelty=round(1 - blend.fit.harmony, 4),
            user_affinity=round(max(0, min(1, mean(bottle.taste for bottle in bottles))), 4),
            redundancy_penalty=round(blend.fit.copies, 4),
            overload_penalty=round(blend.fit.overload, 4),
            known_pairing=max((0.5 + PAIR_LIFT[pair.kind] for *_, pair in published), default=0.5),
        ),
        shared_notes=sorted(set.intersection(*notes)),
        shared_accords=sorted(set.intersection(*accords)),
        bridge_signals=list(dict.fromkeys(x for link in ties for x in (link.first, link.second))),
        complementary_signals=[trait for share in shares[1:] for trait in share.only_here],
        best_contexts=sorted(set.intersection(*seasons))
        + ([goal] if goal in ("daytime", "evening") else []),
        reasons=reasons,
        warnings=warnings,
        total_sprays=sum(blend.sprays),
        evidence_coverage=round(coverage, 4),
        algorithm_version=LAYERING_ALGORITHM_VERSION,
        evidence_label=label,
        verdict="Needs a wear test"
        if label == "limited"
        else "Strong fit"
        if score >= 0.80
        else "Promising blend"
        if score >= 0.55
        else "Bold experiment"
        if score >= 0.30
        else "Tricky balance",
        evidence_summary=summary,
        explanation=LayeringExplanation(
            why_they_fit=why,
            what_changes=changes,
            watch_out_for=warnings
            or ["Nothing in the recorded information suggests a clash or a balance problem."],
        ),
        pairing_evidence=[f"Recommended by {pair.source}" for *_, pair in published],
        filter_effects=effects,
        analysis=BlendAnalysis(
            formulas=model.knowledge().formulas,
            character=[
                BlendTrait(label=FACETS[facet].label, percent=_percent(share))
                for facet, share in _strongest(whole, 6, 0.03)
            ],
            shares=shares,
            timeline=timeline,
            connections=ties,
            clashes=clashes,
            goal_effect=effect,
            measures=_measures(blend, known),
            sources=[
                BlendSource(title=pair.source, url=pair.url, kind=pair.kind)
                for pair in {pair.url: pair for *_, pair in published}.values()
            ],
            confidence=BlendConfidence(
                label="High" if label == "strong" else "Medium" if label == "partial" else "Low",
                percent=_percent(coverage),
                missing=_missing(bottles),
                own_ratings=len(ratings or []),
            ),
        ),
    )
