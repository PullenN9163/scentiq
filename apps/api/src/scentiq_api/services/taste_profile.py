"""Shared, inspectable taste learning from explicit preferences and rated experience."""

import hashlib
import json
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from statistics import mean
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload, selectinload

from scentiq_api.models import (
    Fragrance,
    FragranceAccord,
    FragranceNote,
    UserCollectionItem,
    UserPreference,
    WearFeedback,
    WearLog,
)
from scentiq_api.models.layer_stacks import LayerStackItem, LayerStackWear
from scentiq_api.models.learning import InteractionEvent
from scentiq_api.models.planning import Recommendation, RecommendationDecision
from scentiq_api.models.recommendation_choices import RecommendationFeedback
from scentiq_api.models.taste import UserTasteProfile
from scentiq_api.services.events import DISCOVER_OPEN

IMPLICIT_WINDOW = timedelta(days=120)
IMPLICIT_LIMIT = 300
IMPLICIT_LIKE = 4.0
IMPLICIT_DISLIKE = 2.0
# Interaction events that say something about taste, as the rating they stand for.
EVENT_RATINGS = {
    "stack_save": IMPLICIT_LIKE,
    "stack_wear": IMPLICIT_LIKE,
    "stack_discard": IMPLICIT_DISLIKE,
    "dislike": 1.5,
    "like": 4.5,
}


def fragrance_features(fragrance: Fragrance) -> set[str]:
    values = {f"accord:{link.accord.slug}" for link in fragrance.accord_links}
    values.update(f"note:{link.note.slug}" for link in fragrance.note_links)
    if fragrance.olfactory_family:
        values.add("family:" + fragrance.olfactory_family.casefold().replace(" ", "-"))
    return values


@dataclass(frozen=True)
class TasteProfile:
    version: str
    features: dict[str, float]
    excluded_ids: frozenset[UUID]
    variety: str

    @property
    def ranking_features(self) -> dict[str, float]:
        """Keep Discover browsing out of general model prompts."""
        return {
            k: v
            for k, v in self.features.items()
            if not k.startswith(("browse:", "market:", "wishlist:"))
        }

    def affinity(self, fragrance: Fragrance) -> float:
        values = [
            self.features[key] for key in fragrance_features(fragrance) if key in self.features
        ]
        return mean(values) if values else 0.0

    def evidence(self, fragrance: Fragrance) -> list[str]:
        return sorted(key for key in fragrance_features(fragrance) if key in self.features)


class TasteProfileService:
    def __init__(self, session: Session) -> None:
        self.session = session

    def for_user(self, user_id: UUID) -> TasteProfile:
        preferences = self.session.get(UserPreference, user_id)
        collection = list(
            self.session.scalars(
                select(UserCollectionItem)
                .where(UserCollectionItem.user_id == user_id)
                .options(
                    joinedload(UserCollectionItem.fragrance)
                    .selectinload(Fragrance.accord_links)
                    .joinedload(FragranceAccord.accord),
                    joinedload(UserCollectionItem.fragrance)
                    .selectinload(Fragrance.note_links)
                    .joinedload(FragranceNote.note),
                )
            )
        )
        return self.from_collection(user_id, preferences, collection)

    def from_collection(
        self,
        user_id: UUID,
        preferences: UserPreference | None,
        collection: list[UserCollectionItem],
    ) -> TasteProfile:
        """Reuse a complete member collection, including ratings on non-owned items."""
        if any(item.user_id != user_id for item in collection) or (
            preferences and preferences.user_id != user_id
        ):
            raise ValueError("Mismatched member inputs")
        ratings: dict[UUID, list[float]] = defaultdict(list)
        fragrances = {item.fragrance_id: item.fragrance for item in collection}
        # Duplicate bottle/decant rows contribute a single average personal rating.
        item_ratings: dict[UUID, list[float]] = defaultdict(list)
        for item in collection:
            if item.user_rating is not None:
                item_ratings[item.fragrance_id].append(float(item.user_rating))
        for fragrance_id, values in item_ratings.items():
            ratings[fragrance_id].append(mean(values))
        # Preserve every rating, even repeated ratings of the same fragrance.
        wear_ratings = (
            select(UserCollectionItem.fragrance_id, WearFeedback.rating)
            .join(WearLog, WearLog.collection_item_id == UserCollectionItem.id)
            .join(WearFeedback, WearFeedback.wear_log_id == WearLog.id)
            .where(WearLog.user_id == user_id, WearFeedback.rating.is_not(None))
        )
        stack_ratings = (
            select(LayerStackItem.fragrance_id, LayerStackWear.rating)
            .join(LayerStackWear, LayerStackWear.stack_id == LayerStackItem.stack_id)
            .where(LayerStackWear.user_id == user_id, LayerStackWear.rating.is_not(None))
        )
        for fragrance_id, rating in self.session.execute(wear_ratings.union_all(stack_ratings)):
            ratings[fragrance_id].append(float(rating))
        disliked_ids = set(
            self.session.scalars(
                select(RecommendationFeedback.fragrance_id).where(
                    RecommendationFeedback.user_id == user_id,
                    RecommendationFeedback.reason == "dislike_scent",
                )
            )
        )
        for fragrance_id in disliked_ids:
            ratings[fragrance_id].append(1.0)
        # Implicit signals: what the member accepted, replaced, rejected or dismissed, and which
        # blends they saved or discarded. Each counts as a mild 4 (liked) or 2 (disliked) rating,
        # so explicit ratings and preferences still dominate.
        for fragrance_id, rating in self._implicit_ratings(user_id):
            ratings[fragrance_id].append(rating)
        learned: dict[str, list[float]] = defaultdict(list)
        for fragrance_id, values in ratings.items():
            if fragrance_id in fragrances:
                for key in fragrance_features(fragrances[fragrance_id]):
                    learned[key].append((mean(values) - 3) / 2)
        features = {key: round(mean(values), 4) for key, values in learned.items()}
        if preferences:
            for kind, prefix in (("notes", "note"), ("accords", "accord"), ("families", "family")):
                for polarity, value in (("liked", 1.0), ("disliked", -1.0)):
                    features.update(
                        {
                            f"{prefix}:{key}": value
                            for key in getattr(preferences, f"{polarity}_{kind}")
                        }
                    )
        exclusions = frozenset(
            {UUID(value) for value in (preferences.excluded_fragrance_ids if preferences else [])}
            | disliked_ids
        )
        features.update(self._discovery_features(user_id, collection, exclusions))
        variety = preferences.variety_preference if preferences else "balanced"
        version = hashlib.sha256(
            json.dumps(
                {
                    "features": features,
                    "excluded": sorted(map(str, exclusions)),
                    "variety": variety,
                    "algorithm": "taste-v2",
                },
                sort_keys=True,
            ).encode()
        ).hexdigest()
        cached = self.session.get(UserTasteProfile, user_id)
        if cached is None:
            cached = UserTasteProfile(user_id=user_id, version=version, features=features)
            try:
                with self.session.begin_nested():
                    self.session.add(cached)
                    self.session.flush()
            except IntegrityError:
                # Another request initialized the same member's cache. The derived
                # response remains authoritative; do not roll back the parent request.
                cached = self.session.get(UserTasteProfile, user_id)
                if cached is not None:
                    cached.version, cached.features = version, features
        elif cached.version != version:
            cached.version, cached.features = version, features
        self.session.flush()
        return TasteProfile(version, features, exclusions, variety)

    def _discovery_features(
        self, user_id: UUID, collection: list[UserCollectionItem], excluded: frozenset[UUID]
    ) -> dict[str, float]:
        """Learn low-confidence interest separately from explicit likes/dislikes."""
        recent = self.session.execute(
            select(InteractionEvent.fragrance_ids, InteractionEvent.created_at)
            .where(
                InteractionEvent.user_id == user_id,
                InteractionEvent.event_type == DISCOVER_OPEN,
                InteractionEvent.created_at >= datetime.now(UTC) - timedelta(days=30),
            )
            .order_by(InteractionEvent.created_at.desc(), InteractionEvent.id)
            .limit(60)
        )
        browsed: dict[UUID, float] = {}
        recent_cutoff = datetime.now(UTC) - timedelta(days=7)
        for values, event_at in recent:
            if len(values) != 1:
                continue
            try:
                item_id = UUID(values[0])
            except ValueError, TypeError:
                continue
            if item_id not in excluded:
                timestamp = event_at if event_at.tzinfo else event_at.replace(tzinfo=UTC)
                browsed.setdefault(item_id, 1.0 if timestamp >= recent_cutoff else 0.5)
            if len(browsed) >= 24:
                break
        owned = {
            item.fragrance_id: item.fragrance
            for item in collection
            if item.status == "owned"
            and item.fragrance_id not in excluded
            and (item.user_rating is None or item.user_rating >= 3)
        }
        features: dict[str, float] = {}
        markets: dict[str, float] = defaultdict(float)
        for saved in collection:
            if (
                saved.status == "wishlist"
                and saved.fragrance_id not in excluded
                and saved.fragrance_id not in owned
                and saved.user_rating is None
            ):
                for key in fragrance_features(saved.fragrance):
                    features[f"wishlist:{key}"] = 1.0
        for item in owned.values():
            if item.gender:
                markets[item.gender] += 1
        if browsed:
            fragrances = self.session.scalars(
                select(Fragrance)
                .where(Fragrance.id.in_(browsed), Fragrance.owner_user_id.is_(None))
                .options(
                    selectinload(Fragrance.accord_links).joinedload(FragranceAccord.accord),
                    selectinload(Fragrance.note_links).joinedload(FragranceNote.note),
                )
            )
            for fragrance in fragrances:
                weight = browsed[fragrance.id]
                for key in fragrance_features(fragrance):
                    browse_key = f"browse:{key}"
                    features[browse_key] = max(weight, features.get(browse_key, 0))
                if fragrance.gender and fragrance.id not in owned:
                    markets[fragrance.gender] += 0.5 * weight
        total = sum(markets.values())
        if total:
            features.update(
                {f"market:{key}": round(value / total, 4) for key, value in markets.items()}
            )
        return features

    def _implicit_ratings(self, user_id: UUID) -> list[tuple[UUID, float]]:
        """Mild pseudo-ratings from recent behaviour, bounded in age and count."""
        since = datetime.now(UTC) - IMPLICIT_WINDOW
        output: list[tuple[UUID, float]] = []
        for action, recommended, selected in self.session.execute(
            select(
                RecommendationDecision.action,
                Recommendation.fragrance_id,
                RecommendationDecision.selected_fragrance_id,
            )
            .join(Recommendation, Recommendation.id == RecommendationDecision.recommendation_id)
            .where(
                RecommendationDecision.user_id == user_id,
                RecommendationDecision.created_at >= since,
            )
            .order_by(RecommendationDecision.created_at.desc())
            .limit(IMPLICIT_LIMIT)
        ):
            if action in ("accepted", "replaced") and selected is not None:
                output.append((selected, IMPLICIT_LIKE))
                if action == "replaced":
                    output.append((recommended, IMPLICIT_DISLIKE))
            elif action in ("rejected", "dismissed"):
                output.append((recommended, IMPLICIT_DISLIKE))
        for event_type, fragrance_ids in self.session.execute(
            select(InteractionEvent.event_type, InteractionEvent.fragrance_ids)
            .where(
                InteractionEvent.user_id == user_id,
                InteractionEvent.created_at >= since,
                InteractionEvent.event_type.in_(tuple(EVENT_RATINGS)),
            )
            .order_by(InteractionEvent.created_at.desc())
            .limit(IMPLICIT_LIMIT)
        ):
            for value in fragrance_ids:
                output.append((UUID(value), EVENT_RATINGS[event_type]))
        return output
