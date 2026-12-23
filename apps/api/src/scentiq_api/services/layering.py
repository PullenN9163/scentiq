from __future__ import annotations

import random
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from itertools import combinations
from statistics import mean
from typing import Literal, cast
from uuid import UUID

from scentiq_api.errors import not_found, unprocessable
from scentiq_api.models import Fragrance, UserCollectionItem, WearLog
from scentiq_api.models.layer_stacks import LayerStack, LayerStackItem, LayerStackWear
from scentiq_api.repositories import HybridJobRepository, LayeringRepository
from scentiq_api.schemas import LayeringMode, LayeringSuggestion
from scentiq_api.schemas.layering import (
    LayeringGoal,
    LayeringIntelligencePage,
    LayeringStackSuggestion,
    LayeringStackWearResponse,
    LayeringSwap,
    LayeringSwapIdea,
    LayeringTuneResponse,
    SavedLayeringStack,
)
from scentiq_api.services import blend_model as model
from scentiq_api.services.blend_model import Blend, PairNumbers, Scent
from scentiq_api.services.fragrances import to_fragrance_summary
from scentiq_api.services.hybrid_jobs import HybridJobService
from scentiq_api.services.layer_stack_scoring import (
    AUTO_COLLECTION_LIMIT,
    Bottle,
    Performance,
    describe,
    final_score,
    score_stack,
    supported_goals,
    to_bottle,
)
from scentiq_api.services.recommendation_scoring import pair_score
from scentiq_api.services.taste_profile import TasteProfile, TasteProfileService

# A swap has to be worth this much before a bottle the member chose is replaced.
WORTH_SWAPPING = 0.02

Inputs = tuple[dict[UUID, float], int | None, Performance]


def _keys(scents: tuple[Scent, ...]) -> tuple[str, ...]:
    return tuple(scent.key for scent in scents)


def _weighted_keys(item: Fragrance, relationship: str) -> dict[str, float]:
    links = getattr(item, relationship)
    if relationship == "accord_links":
        return {link.accord.slug: float(link.weight) for link in links}
    return {link.note.slug: float(link.weight or 0.5) for link in links}


@dataclass(frozen=True)
class PreloadedLayering:
    """Everything one suggestion run reads from the database, loaded once and reusable."""

    owned: list[Fragrance]
    profile: TasteProfile
    history: list[LayerStack]
    inputs: Inputs


class LayeringService:
    """Score, suggest, tune and save blends of the member's own bottles.

    Results are deterministic and are never reordered by a language model. No chemistry or safety
    claim is made.
    """

    def __init__(self, repository: LayeringRepository) -> None:
        self._repository = repository

    def _inputs(
        self,
        user_id: UUID,
        profile: TasteProfile | None = None,
        *,
        collection: list[UserCollectionItem] | None = None,
    ) -> Inputs:
        if collection is None:
            collection = self._repository.collection_items(user_id)
        counts = self._repository.wear_counts(user_id)
        preferences = self._repository.preferences(user_id)
        profile = profile or TasteProfileService(self._repository._session).for_user(user_id)
        affinity = {
            item.fragrance_id: 0.5
            + ((item.user_rating or 3) - 3) * 0.1
            + min(counts.get(item.fragrance_id, 0), 10) * 0.01
            # Stack ratings also inform exact-stack history; bound the shared
            # contribution so one rating cannot overwhelm composition evidence.
            + 0.05 * profile.affinity(item.fragrance)
            for item in collection
        }
        performance = {
            item.fragrance_id: (
                item.custom_projection,
                float(item.custom_longevity) if item.custom_longevity is not None else None,
            )
            for item in collection
        }
        return affinity, preferences.maximum_sprays if preferences else None, performance

    @staticmethod
    def _ratings(history: list[LayerStack], fragrance_ids: set[UUID]) -> list[int]:
        """The member's own ratings of exactly these bottles worn together."""
        return [
            wear.rating
            for saved in history
            if {item.fragrance_id for item in saved.items} == fragrance_ids
            for wear in saved.wears
            if wear.rating is not None
        ]

    def _score(
        self,
        user_id: UUID,
        items: list[Fragrance],
        *,
        mode: LayeringMode,
        goal: LayeringGoal | None,
        history: list[LayerStack] | None = None,
        inputs: Inputs | None = None,
    ) -> LayeringStackSuggestion:
        affinity, maximum_sprays, performance = inputs or self._inputs(user_id)
        if history is None:
            history = self._repository.stacks(user_id)
        return score_stack(
            [to_bottle(item, affinity, performance) for item in items],
            mode=mode,
            goal=goal,
            maximum_sprays=maximum_sprays,
            ratings=self._ratings(history, {item.id for item in items}),
        )

    def evaluate_stack(
        self,
        user_id: UUID,
        fragrance_ids: list[UUID],
        *,
        mode: LayeringMode = "balanced",
        goal: LayeringGoal | None = None,
    ) -> LayeringStackSuggestion:
        self._check_ids(fragrance_ids)
        owned = {item.id: item for item in self._repository.owned_pair(user_id, set(fragrance_ids))}
        if len(owned) != len(fragrance_ids):
            raise not_found("An owned fragrance was not found")
        inputs = self._inputs(user_id)
        self._check_ceiling(inputs[1], len(fragrance_ids))
        return self._score(
            user_id,
            [owned[item_id] for item_id in fragrance_ids],
            mode=mode,
            goal=goal,
            inputs=inputs,
        )

    @staticmethod
    def _check_ids(fragrance_ids: list[UUID]) -> None:
        if len(fragrance_ids) not in (2, 3) or len(set(fragrance_ids)) != len(fragrance_ids):
            raise unprocessable("invalid_stack", "Choose two or three distinct owned fragrances")

    @staticmethod
    def _check_ceiling(maximum: int | None, count: int) -> None:
        if maximum is not None and maximum < count:
            raise unprocessable(
                "spray_budget_too_low",
                "Your spray ceiling must allow at least one spray for each fragrance in this stack",
            )

    def tune_stack(
        self,
        user_id: UUID,
        fragrance_ids: list[UUID],
        *,
        locked_ids: list[UUID] | None = None,
        mode: LayeringMode = "balanced",
        goal: LayeringGoal | None = None,
    ) -> LayeringTuneResponse:
        """Re-make a blend for a preset from the member's own shelf.

        Locked bottles stay, or the first one when none are locked. The others change only for a
        better blend. When everything is locked, the sprays change and one swap is suggested.
        """
        self._check_ids(fragrance_ids)
        loaded = self.preload(user_id)
        affinity, maximum, performance = loaded.inputs
        self._check_ceiling(maximum, len(fragrance_ids))
        shelf = {item.id: item for item in loaded.owned}
        if not set(fragrance_ids) <= shelf.keys():
            raise not_found("An owned fragrance was not found")
        bottles = {
            str(item.id): to_bottle(item, affinity, performance)
            for item in loaded.owned
            if item.id in fragrance_ids or item.id not in loaded.profile.excluded_ids
        }
        original = [bottles[str(item_id)] for item_id in fragrance_ids]
        held = [str(item_id) for item_id in locked_ids or fragrance_ids[:1]]
        everything_locked = len(held) == len(fragrance_ids)
        cache: dict[tuple[str, str], PairNumbers] = {}

        def of(blend: Blend) -> list[Bottle]:
            return [bottles[scent.key] for scent in blend.scents]

        def worth(blend: Blend) -> float:
            chosen = of(blend)
            ids = {bottle.item.id for bottle in chosen}
            return final_score(blend, chosen, self._ratings(loaded.history, ids))

        def score(chosen: list[Bottle]) -> Blend:
            return model.score_blend(
                [bottle.scent for bottle in chosen],
                mode=mode,
                goal=goal,
                maximum=maximum,
                cache=cache,
            )

        def complete(kept: list[Bottle]) -> list[Blend]:
            return model.search(
                [bottle.scent for bottle in kept],
                [bottle.scent for bottle in bottles.values()],
                len(original),
                mode=mode,
                goal=goal,
                maximum=maximum,
                worth=worth,
                beam=12,
                thirds=48,
                cache=cache,
            )

        def in_place(blend: Blend, kept: set[str]) -> list[Bottle]:
            """Bottles that stay keep their position; new ones fill the gaps."""
            keys = {scent.key for scent in blend.scents}
            new = iter(scent.key for scent in blend.scents if scent.key not in kept)
            return [
                bottle if bottle.scent.key in keys & kept else bottles[next(new)]
                for bottle in original
            ]

        def answer(chosen: list[Bottle], earlier: bool = False) -> LayeringStackSuggestion:
            ids = {bottle.item.id for bottle in chosen}
            return describe(
                score(chosen),
                chosen,
                mode=mode,
                goal=goal,
                maximum=maximum,
                ratings=self._ratings(loaded.history, ids),
                earlier=original if earlier else None,
            ).model_copy(update={"profile_version": loaded.profile.version})

        before = score(original)
        if everything_locked:
            return LayeringTuneResponse(
                suggestion=answer(original),
                swaps=[],
                best_swap=self._best_swap(original, worth(before), complete, worth, bottles),
                alternatives=[],
            )
        ranked = complete([bottles[key] for key in held])
        keys = {bottle.scent.key for bottle in original}

        def improves(blend: Blend) -> bool:
            """A preset must not be answered with a blend that leans the other way."""
            return goal is None or (blend.goal_fit or 0) >= (before.goal_fit or 0)

        best = next((blend for blend in ranked if improves(blend)), before)
        if worth(best) < worth(before) + WORTH_SWAPPING:
            best = before
        kept = keys & {scent.key for scent in best.scents}
        chosen = in_place(best, kept)
        taken = {bottle.scent.key for bottle in chosen}
        alternatives = []
        for blend in ranked:
            found = {scent.key for scent in blend.scents}
            if found == taken or not improves(blend):
                continue
            alternatives.append(answer(in_place(blend, keys & found)))
            if len(alternatives) == 4:
                break
        swaps = [
            LayeringSwap(
                removed=to_fragrance_summary(old.item), added=to_fragrance_summary(new.item)
            )
            for old, new in zip(original, chosen, strict=True)
            if old.scent.key != new.scent.key
        ]
        return LayeringTuneResponse(
            suggestion=answer(chosen, earlier=True), swaps=swaps, alternatives=alternatives
        )

    @staticmethod
    def _best_swap(
        original: list[Bottle],
        current: float,
        complete: Callable[[list[Bottle]], list[Blend]],
        worth: Callable[[Blend], float],
        bottles: dict[str, Bottle],
    ) -> LayeringSwapIdea | None:
        """The one bottle whose replacement would help most, if any would."""
        keys = {bottle.scent.key for bottle in original}
        best: tuple[float, Bottle, Bottle] | None = None
        for removed in original[1:]:
            for blend in complete([bottle for bottle in original if bottle is not removed]):
                added = next((s.key for s in blend.scents if s.key not in keys), None)
                if added is None:
                    continue
                value = worth(blend)
                if value >= current + WORTH_SWAPPING and (best is None or value > best[0]):
                    best = (value, removed, bottles[added])
                break
        if best is None:
            return None
        return LayeringSwapIdea(
            removed=to_fragrance_summary(best[1].item),
            added=to_fragrance_summary(best[2].item),
            score_percent=round(100 * best[0]),
        )

    def preload(
        self,
        user_id: UUID,
        profile: TasteProfile | None = None,
        *,
        collection: list[UserCollectionItem] | None = None,
    ) -> PreloadedLayering:
        """One load of owned scents, taste, saved stacks and inputs for many suggestion runs."""
        profile = profile or TasteProfileService(self._repository._session).for_user(user_id)
        if collection is None:
            owned = self._repository.owned(user_id)
        else:
            # The planner has already loaded this member's bottles and scent metadata.
            if any(item.user_id != user_id or item.status != "owned" for item in collection):
                raise ValueError("Expected the member's owned collection")
            owned = list({item.fragrance_id: item.fragrance for item in collection}.values())
        return PreloadedLayering(
            owned=owned,
            profile=profile,
            history=self._repository.stacks(user_id),
            inputs=self._inputs(user_id, profile, collection=collection),
        )

    def stack_suggestions(
        self,
        user_id: UUID,
        *,
        anchor_id: UUID | None = None,
        mode: LayeringMode = "balanced",
        goal: LayeringGoal | None = None,
        limit: int = 12,
        include_triples: bool = True,
        stack_size: Literal[2, 3] | None = None,
        surprise_seed: int | None = None,
        exclude_ids: set[UUID] | None = None,
        preloaded: PreloadedLayering | None = None,
    ) -> list[LayeringStackSuggestion]:
        loaded = preloaded or self.preload(user_id)
        owned, profile = loaded.owned, loaded.profile
        owned = [
            item
            for item in owned
            if item.id not in profile.excluded_ids and not (exclude_ids and item.id in exclude_ids)
        ]
        # Choose bounded anchors from personal affinity rather than alphabetic collection order.
        owned.sort(key=lambda item: (-profile.affinity(item), str(item.id)))
        history, inputs = loaded.history, loaded.inputs
        if inputs[1] is not None and inputs[1] < 2:
            return []
        if inputs[1] is not None and inputs[1] < 3:
            include_triples = False
        if stack_size == 2:
            include_triples = False
        if anchor_id:
            anchors = [item for item in owned if item.id == anchor_id]
            if not anchors:
                raise not_found("Owned anchor fragrance not found")
        else:
            # Bounded anchors. Surprise me (a seed) samples them at random; otherwise they follow
            # personal affinity so plain suggestions stay deterministic.
            anchors = (
                random.Random(surprise_seed).sample(owned, min(8, len(owned)))
                if surprise_seed is not None
                else owned[:8]
            )
        affinity, maximum, performance = inputs
        bottles = {
            str(item.id): to_bottle(item, affinity, performance)
            for item in {
                item.id: item for item in [*owned[:AUTO_COLLECTION_LIMIT], *anchors]
            }.values()
        }
        shelf = [bottle.scent for bottle in bottles.values()]
        cache: dict[tuple[str, str], PairNumbers] = {}
        found: dict[frozenset[str], tuple[float, Blend]] = {}

        def of(blend: Blend) -> list[Bottle]:
            return [bottles[scent.key] for scent in blend.scents]

        def ratings(blend: Blend) -> list[int]:
            return self._ratings(history, {bottle.item.id for bottle in of(blend)})

        def worth(blend: Blend) -> float:
            return final_score(blend, of(blend), ratings(blend))

        sizes = [stack_size] if stack_size else [2, 3] if include_triples else [2]
        for anchor in anchors:
            for size in sizes:
                if size > len(shelf) or (size == 3 and not include_triples):
                    continue
                for blend in model.search(
                    [bottles[str(anchor.id)].scent],
                    shelf,
                    size,
                    mode=mode,
                    goal=goal,
                    maximum=maximum,
                    worth=worth,
                    cache=cache,
                ):
                    key = frozenset(scent.key for scent in blend.scents)
                    if key not in found:
                        found[key] = (worth(blend), blend)
        ranked = sorted(
            self._apply_filters(list(found.values()), mode=mode, goal=goal),
            key=lambda row: (-round(row[0], 4), len(row[1].scents), _keys(row[1].scents)),
        )
        if surprise_seed is not None and ranked:
            ranked = self._surprise_order(ranked, surprise_seed)
        return [
            describe(
                blend, of(blend), mode=mode, goal=goal, maximum=maximum, ratings=ratings(blend)
            ).model_copy(update={"profile_version": profile.version})
            for _, blend in ranked[: max(1, min(limit, 50))]
        ]

    @staticmethod
    def _apply_filters(
        blends: list[tuple[float, Blend]], *, mode: LayeringMode, goal: LayeringGoal | None
    ) -> list[tuple[float, Blend]]:
        """Leave out blends that contradict a setting, unless that would leave nothing."""

        def keep(blend: Blend) -> bool:
            if blend.fit.overload >= 1:
                return False
            if mode == "safe" and (blend.fit.overload > 0 or blend.fit.harmony < 0.3):
                return False
            if mode in ("contrast", "experimental") and blend.fit.copies >= 1:
                return False
            return goal is None or (blend.goal_fit or 0) >= 0.35

        return [row for row in blends if keep(row[1])] or blends

    @staticmethod
    def _surprise_order(ranked: list[tuple[float, Blend]], seed: int) -> list[tuple[float, Blend]]:
        """Weighted random pick from the top results, favouring the stronger ones."""
        pool = ranked[:10]
        weights = [max(0.001, score**4) for score, _ in pool]
        picked = random.Random(seed).choices(range(len(pool)), weights=weights, k=1)[0]
        return [pool[picked], *pool[:picked], *pool[picked + 1 :], *ranked[10:]]

    def intelligence_page(
        self,
        user_id: UUID,
        *,
        anchor_id: UUID | None = None,
        mode: LayeringMode = "balanced",
        goal: LayeringGoal | None = None,
        surprise_seed: int | None = None,
    ) -> LayeringIntelligencePage:
        return LayeringIntelligencePage(
            supported_goals=supported_goals(self._repository.owned(user_id)),
            suggestions=self.stack_suggestions(
                user_id, anchor_id=anchor_id, mode=mode, goal=goal, surprise_seed=surprise_seed
            ),
            saved=self.saved_stacks(user_id),
        )

    def _saved(
        self,
        user_id: UUID,
        stack: LayerStack,
        *,
        owned: dict[UUID, Fragrance] | None = None,
        inputs: Inputs | None = None,
        history: list[LayerStack] | None = None,
    ) -> SavedLayeringStack:
        ids = [item.fragrance_id for item in stack.items]
        owned = (
            owned
            if owned is not None
            else {item.id: item for item in self._repository.owned_pair(user_id, set(ids))}
        )
        if len(ids) not in (2, 3) or not all(item_id in owned for item_id in ids):
            raise not_found("A saved fragrance is no longer owned")
        inputs = inputs or self._inputs(user_id)
        below_ceiling = inputs[1] is not None and inputs[1] < len(ids)
        active_inputs = (inputs[0], None, inputs[2]) if below_ceiling else inputs
        suggestion = self._score(
            user_id,
            [owned[item_id] for item_id in ids],
            mode=cast(LayeringMode, stack.mode),
            goal=cast(LayeringGoal | None, stack.goal),
            inputs=active_inputs,
            history=history,
        )
        if below_ceiling:
            ceiling_warning = (
                "This saved plan exceeds your current spray ceiling; edit it before wearing."
            )
            suggestion.warnings.append(ceiling_warning)
            suggestion.explanation.watch_out_for.append(ceiling_warning)
        ratings = [wear.rating for wear in stack.wears if wear.rating is not None]
        return SavedLayeringStack(
            id=stack.id,
            name=stack.name,
            notes=stack.notes,
            created_at=stack.created_at,
            last_worn_at=max((wear.worn_at for wear in stack.wears), default=None),
            average_rating=round(mean(ratings), 2) if ratings else None,
            wear_count=len(stack.wears),
            suggestion=suggestion,
        )

    def saved_stacks(self, user_id: UUID) -> list[SavedLayeringStack]:
        owned = {item.id: item for item in self._repository.owned(user_id)}
        inputs = self._inputs(user_id)
        history = self._repository.stacks(user_id)
        return [
            self._saved(user_id, stack, owned=owned, inputs=inputs, history=history)
            for stack in history
            if len(stack.items) >= 2 and all(item.fragrance_id in owned for item in stack.items)
        ]

    def save_stack(
        self,
        user_id: UUID,
        fragrance_ids: list[UUID],
        *,
        name: str,
        mode: LayeringMode = "balanced",
        goal: LayeringGoal | None = None,
        notes: str | None = None,
    ) -> SavedLayeringStack:
        if not name.strip() or len(name.strip()) > 120:
            raise unprocessable("invalid_name", "A combination name is required")
        suggestion = self.evaluate_stack(user_id, fragrance_ids, mode=mode, goal=goal)
        stack = LayerStack(
            user_id=user_id,
            name=name.strip(),
            mode=mode,
            goal=goal,
            notes=notes,
            score_snapshot=Decimal(str(suggestion.score)),
            evidence_coverage=Decimal(str(suggestion.evidence_coverage)),
            algorithm_version=suggestion.algorithm_version,
            score_components=suggestion.score_components.model_dump(),
        )
        stack.items = [
            LayerStackItem(
                fragrance_id=item.fragrance.id,
                position=index + 1,
                role=item.role,
                suggested_sprays=item.suggested_sprays,
            )
            for index, item in enumerate(suggestion.items)
        ]
        self._repository.add(stack)
        return self._saved(user_id, stack)

    def _owned_stack(self, user_id: UUID, stack_id: UUID) -> LayerStack:
        stack = self._repository.stack(user_id, stack_id)
        if stack is None:
            raise not_found("Saved combination not found")
        return stack

    def rename_stack(self, user_id: UUID, stack_id: UUID, name: str) -> SavedLayeringStack:
        if not name.strip() or len(name.strip()) > 120:
            raise unprocessable("invalid_name", "A combination name is required")
        stack = self._owned_stack(user_id, stack_id)
        stack.name = name.strip()
        self._repository.flush()
        return self._saved(user_id, stack)

    def delete_stack(self, user_id: UUID, stack_id: UUID) -> None:
        self._repository.delete(self._owned_stack(user_id, stack_id))

    @staticmethod
    def _wear_response(wear: LayerStackWear) -> LayeringStackWearResponse:
        return LayeringStackWearResponse(
            id=wear.id,
            stack_id=wear.stack_id,
            worn_at=wear.worn_at,
            rating=wear.rating,
            notes=wear.notes,
        )

    def history(self, user_id: UUID, stack_id: UUID) -> list[LayeringStackWearResponse]:
        stack = self._owned_stack(user_id, stack_id)
        return [
            self._wear_response(wear)
            for wear in sorted(stack.wears, key=lambda wear: wear.worn_at, reverse=True)
        ]

    def log_stack_wear(
        self,
        user_id: UUID,
        stack_id: UUID,
        *,
        worn_at: datetime | None = None,
        rating: int | None = None,
        notes: str | None = None,
    ) -> LayeringStackWearResponse:
        stack = self._owned_stack(user_id, stack_id)
        suggestion = self.evaluate_stack(
            user_id,
            [item.fragrance_id for item in stack.items],
            mode=cast(LayeringMode, stack.mode),
            goal=cast(LayeringGoal | None, stack.goal),
        )
        if rating is not None and rating not in range(1, 6):
            raise unprocessable("invalid_rating", "Rating must be between one and five")
        worn_at = worn_at or datetime.now(UTC)
        wear = LayerStackWear(
            user_id=user_id, stack_id=stack_id, worn_at=worn_at, rating=rating, notes=notes
        )
        stack.wears.append(wear)
        self._repository.flush()
        if rating is not None:
            HybridJobService(
                HybridJobRepository(self._repository._session)
            ).invalidate_recommendations(user_id, reason="layer_wear_rated")
        collection = {
            item.fragrance_id: item for item in self._repository.collection_items(user_id)
        }
        for item in suggestion.items:
            self._repository.add(
                WearLog(
                    user_id=user_id,
                    collection_item_id=collection[item.fragrance.id].id,
                    worn_at=worn_at,
                    sprays=item.suggested_sprays,
                    notes=notes,
                )
            )
        return self._wear_response(wear)

    def rate_stack_wear(
        self,
        user_id: UUID,
        stack_id: UUID,
        wear_id: UUID,
        *,
        rating: int,
    ) -> LayeringStackWearResponse:
        self._owned_stack(user_id, stack_id)
        wear = self._repository.stack_wear(user_id, stack_id, wear_id)
        if wear is None:
            raise not_found("Combination wear not found")
        if rating not in range(1, 6):
            raise unprocessable("invalid_rating", "Rating must be between one and five")
        previous_rating = wear.rating
        wear.rating = rating
        self._repository.flush()
        if wear.rating != previous_rating:
            HybridJobService(
                HybridJobRepository(self._repository._session)
            ).invalidate_recommendations(user_id, reason="layer_wear_rated")
        return self._wear_response(wear)

    def suggest(
        self,
        user_id: UUID,
        *,
        mode: LayeringMode = "safe",
        limit: int = 12,
        first_id: UUID | None = None,
        second_id: UUID | None = None,
    ) -> list[LayeringSuggestion]:
        results: list[LayeringSuggestion] = []
        if first_id is not None or second_id is not None:
            if first_id is None or second_id is None or first_id == second_id:
                return []
            owned = self._repository.owned_pair(user_id, {first_id, second_id})
            pairs = [tuple(owned)] if len(owned) == 2 else []
        else:
            pairs = list(combinations(self._repository.owned(user_id), 2))
        profile = TasteProfileService(self._repository._session).for_user(user_id)
        for first, second in pairs:
            if first.id in profile.excluded_ids or second.id in profile.excluded_ids:
                continue
            first_notes = _weighted_keys(first, "note_links")
            second_notes = _weighted_keys(second, "note_links")
            shared_notes = sorted(set(first_notes) & set(second_notes))
            first_accords = _weighted_keys(first, "accord_links")
            second_accords = _weighted_keys(second, "accord_links")
            complementary = sorted(set(first_accords) ^ set(second_accords))
            seasons_a = {link.season: float(link.weight) for link in first.seasons}
            seasons_b = {link.season: float(link.weight) for link in second.seasons}
            season_overlap = max(
                (min(weight, seasons_b.get(season, 0.0)) for season, weight in seasons_a.items()),
                default=0.0,
            )
            shared_ratio = len(shared_notes) / max(len(set(first_notes) | set(second_notes)), 1)
            contrast_ratio = len(complementary) / max(
                len(set(first_accords) | set(second_accords)), 1
            )
            score = pair_score(
                shared_ratio,
                contrast_ratio,
                season_overlap,
                mode,
                (profile.affinity(first) + profile.affinity(second)) / 2,
            )
            results.append(
                LayeringSuggestion(
                    first=to_fragrance_summary(first),
                    second=to_fragrance_summary(second),
                    mode=mode,
                    score=round(score, 4),
                    shared_notes=shared_notes,
                    complementary_accords=complementary,
                    season_overlap=round(season_overlap, 4),
                )
            )
        return sorted(
            results,
            key=lambda result: (-result.score, str(result.first.id), str(result.second.id)),
        )[: max(1, min(limit, 50))]
