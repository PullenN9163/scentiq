"""One authoritative wear engine for Today, Week, manual previews and Agent tools."""

import hashlib
import json
import time as timer
from collections.abc import Callable
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from typing import cast
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import Select, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session, joinedload

from scentiq_api.errors import not_found, unprocessable
from scentiq_api.logging import diagnostic_logger, format_runtime_event
from scentiq_api.models import (
    CalendarEvent,
    Fragrance,
    FragranceAccord,
    FragranceNote,
    Recommendation,
    RecommendationCandidate,
    RecommendationDecision,
    UserCollectionItem,
    UserPreference,
    WearFeedback,
    WearLog,
)
from scentiq_api.models.recommendation_choices import RecommendationChoice, RecommendationFeedback
from scentiq_api.repositories.calendar import CalendarRepository
from scentiq_api.repositories.layering import LayeringRepository
from scentiq_api.schemas.layering import LayeringGoal
from scentiq_api.schemas.wear import WearLogResponse
from scentiq_api.schemas.wear_recommendations import (
    RecommendationContext,
    RecommendationDecisionRequest,
    RecommendationDecisionResponse,
    RecommendationPreviewRequest,
    RecommendationWearRequest,
    WearRecommendationCandidate,
    WearRecommendationPlan,
    WearRecommendationResponse,
)
from scentiq_api.services.ai_ranking import ranking_configuration_version
from scentiq_api.services.fragrances import to_fragrance_summary
from scentiq_api.services.layering import LayeringService
from scentiq_api.services.personalized_ranking import rerank
from scentiq_api.services.recommendation_choices import RecommendationChoiceService
from scentiq_api.services.recommendation_context import RecommendationContextBuilder
from scentiq_api.services.taste_profile import TasteProfile, TasteProfileService
from scentiq_api.services.wear_scoring import (
    WEAR_ALGORITHM_VERSION,
    CandidateInput,
    score_candidate,
)

# Better than a typical pair, or the plan leaves the blend out.
MIN_BLEND_PERCENT = 55


def blend_goal(context: RecommendationContext) -> str:
    """The layering goal that best fits the day's weather and daypart."""
    if context.high_celsius is not None and context.high_celsius <= 10:
        return "warmer"
    if context.high_celsius is not None and context.high_celsius >= 26:
        return "fresher"
    return "evening" if context.daypart == "night" else "daytime"


def aware(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def season_for(day: date, latitude: float | None) -> str:
    season = ("winter", "spring", "summer", "fall")[(day.month % 12) // 3]
    if latitude is not None and latitude < 0:
        season = {"winter": "summer", "spring": "fall", "summer": "winter", "fall": "spring"}[
            season
        ]
    return season


class WearRecommendationService:
    def __init__(
        self, session: Session, *, clock: Callable[[], datetime] = lambda: datetime.now(UTC)
    ) -> None:
        self.session = session
        self.clock = clock
        # Milliseconds spent building candidate inputs during the current plan (diagnostics only).
        self._inputs_ms = 0.0
        self._builder = RecommendationContextBuilder(session, clock=clock)
        self._history: dict[UUID, list[tuple[WearLog, WearFeedback | None]]] = {}
        self._rejects: dict[UUID, list[tuple[datetime, object]]] = {}
        self._profiles: dict[UUID, TasteProfile] = {}
        self._owned_ids: dict[UUID, set[UUID]] = {}
        self._too_strong_ids: dict[UUID, set[UUID]] = {}

    def _preferences(self, user_id: UUID) -> UserPreference | None:
        return self.session.get(UserPreference, user_id)

    def _owned_fragrance_ids(self, user_id: UUID) -> set[UUID]:
        """Ids of the fragrances the member owns, queried once per request."""
        owned = self._owned_ids.get(user_id)
        if owned is None:
            owned = set(
                self.session.scalars(
                    select(UserCollectionItem.fragrance_id).where(
                        UserCollectionItem.user_id == user_id,
                        UserCollectionItem.status == "owned",
                    )
                )
            )
            self._owned_ids[user_id] = owned
        return owned

    def _taste_profile(self, user_id: UUID) -> TasteProfile:
        """The member's taste profile, built once per request.

        Building it takes several database round trips, and a plan asks for it once for itself
        and once per context it generates, so a week of plans rebuilt it eight times.
        """
        profile = self._profiles.get(user_id)
        if profile is None:
            profile = TasteProfileService(self.session).for_user(user_id)
            self._profiles[user_id] = profile
        return profile

    def _zone(self, preferences: UserPreference | None) -> ZoneInfo:
        try:
            return ZoneInfo(preferences.timezone if preferences and preferences.timezone else "UTC")
        except ZoneInfoNotFoundError:
            return ZoneInfo("UTC")

    def _owned(self, user_id: UUID, *, build_profile: bool = False) -> list[UserCollectionItem]:
        query = select(UserCollectionItem).where(UserCollectionItem.user_id == user_id)
        if not build_profile:
            query = query.where(UserCollectionItem.status == "owned")
        items = list(
            self.session.scalars(
                query.options(
                    joinedload(UserCollectionItem.fragrance).joinedload(Fragrance.brand),
                    joinedload(UserCollectionItem.fragrance).selectinload(Fragrance.seasons),
                    joinedload(UserCollectionItem.fragrance).selectinload(Fragrance.occasions),
                    joinedload(UserCollectionItem.fragrance).joinedload(Fragrance.community),
                    joinedload(UserCollectionItem.fragrance)
                    .selectinload(Fragrance.note_links)
                    .joinedload(FragranceNote.note),
                    joinedload(UserCollectionItem.fragrance)
                    .selectinload(Fragrance.accord_links)
                    .joinedload(FragranceAccord.accord),
                ).order_by(UserCollectionItem.created_at, UserCollectionItem.id)
            )
        )
        if build_profile:
            self._profiles[user_id] = TasteProfileService(self.session).from_collection(
                user_id, self._preferences(user_id), items
            )
            items = [item for item in items if item.status == "owned"]
        self._owned_ids[user_id] = {item.fragrance_id for item in items}
        return items

    def _context(
        self,
        user_id: UUID,
        when: datetime,
        *,
        source: str,
        key: str,
        duration_minutes: int | None = None,
    ) -> RecommendationContext:
        return RecommendationContext.model_validate(
            self._builder.build(
                user_id, when, source=source, key=key, duration_minutes=duration_minutes
            )
        )

    def _plan(self, user_id: UUID, days: int) -> WearRecommendationPlan:
        plan_started = timer.monotonic()
        self._inputs_ms = 0.0
        preferences = self._preferences(user_id)
        zone = self._zone(preferences)
        today = self.clock().astimezone(zone).date()
        collection = self._owned(user_id, build_profile=True)
        profile = self._taste_profile(user_id)
        owned = [item for item in collection if item.fragrance_id not in profile.excluded_ids]
        loaded_at = timer.monotonic()
        gaps = []
        if not owned:
            gaps.append("Add an owned fragrance to receive recommendations.")
        if not preferences or not preferences.timezone:
            gaps.append("Timezone is unknown; dates use UTC until you save a location.")
        start = datetime.combine(today, time.min, zone)
        end = datetime.combine(today + timedelta(days=days), time.min, zone)
        events = CalendarRepository(self.session).list_events(
            user_id, start, end, include_hidden=False
        )
        events_at = timer.monotonic()
        self._builder.preload(
            user_id, today, days, preferences.location_label if preferences else None
        )
        contexts = []
        for offset in range(days):
            day = today + timedelta(days=offset)
            # Stable hour buckets refresh Today without changing every reload.
            when = (
                self.clock().astimezone(zone).replace(minute=0, second=0, microsecond=0)
                if offset == 0
                else datetime.combine(day, time(9), zone)
            )
            context = self._context(user_id, when, source="day", key=f"day:{day}")
            day_start = datetime.combine(day, time.min, zone)
            day_end = datetime.combine(day + timedelta(days=1), time.min, zone)

            def overlaps_day(
                event: CalendarEvent,
                day: date = day,
                day_start: datetime = day_start,
                day_end: datetime = day_end,
            ) -> bool:
                if event.is_all_day:
                    return aware(event.starts_at).date() <= day < aware(event.ends_at).date()
                return aware(event.starts_at) < day_end and aware(event.ends_at) > day_start

            def event_window(
                event: CalendarEvent,
                when: datetime = when,
                day_end: datetime = day_end,
                day_start: datetime = day_start,
                offset: int = offset,
            ) -> tuple[datetime, int]:
                if event.is_all_day:
                    target = when
                    ending = day_end
                else:
                    target = max(aware(event.starts_at), self.clock() if offset == 0 else day_start)
                    target = target.replace(second=0, microsecond=0)
                    ending = aware(event.ends_at)
                return target, min(
                    31 * 24 * 60, max(1, int((ending - target).total_seconds() / 60))
                )

            relevant_events = sorted(
                [
                    event
                    for event, _, _ in events
                    if overlaps_day(event)
                    and (event.is_all_day or offset > 0 or aware(event.ends_at) > self.clock())
                ],
                key=lambda event: aware(event.starts_at),
            )
            if relevant_events:
                primary_event = relevant_events[0]
                target, duration = event_window(primary_event)
                context = self._context(
                    user_id, target, source="day", key=f"day:{day}", duration_minutes=duration
                )
                context = context.model_copy(
                    update={
                        "occasion": primary_event.event_type,
                        "formality": primary_event.formality,
                        "setting": primary_event.setting,
                        "calendar_event_id": primary_event.id,
                    }
                )
            if (
                context.high_celsius is None
                and "Weather unavailable; weather scoring is neutral." not in gaps
            ):
                gaps.append("Weather unavailable; weather scoring is neutral.")
            contexts.append(context)
            signatures: set[tuple[str, str | None, str | None, str]] = set()
            for event, _, _ in events:
                if not overlaps_day(event) or (
                    offset == 0 and not event.is_all_day and aware(event.ends_at) <= self.clock()
                ):
                    continue
                event_when, duration = event_window(event)
                event_context = self._context(
                    user_id,
                    event_when,
                    source="event",
                    key=f"event:{event.id}:{day}",
                    duration_minutes=duration,
                )
                event_context = event_context.model_copy(
                    update={
                        "calendar_event_id": event.id,
                        "occasion": event.event_type,
                        "formality": event.formality,
                        "setting": event.setting,
                    }
                )
                signature = (
                    event.event_type,
                    event.formality,
                    event.setting,
                    event_context.daypart,
                )
                if signature not in signatures:
                    contexts.append(event_context)
                    signatures.add(signature)
        contexts_at = timer.monotonic()
        recommendations = []
        planned: dict[UUID, int] = {}
        # Accepted selections are stable even when context inputs are refreshed. One query
        # finds them for every context at once; the newest per context wins.
        accepted_by_key: dict[str, Recommendation] = {}
        if owned and contexts:
            for row in self.session.scalars(
                select(Recommendation)
                .join(
                    RecommendationDecision,
                    RecommendationDecision.recommendation_id == Recommendation.id,
                )
                .where(
                    Recommendation.user_id == user_id,
                    Recommendation.context_key.in_([context.context_key for context in contexts]),
                    ~select(WearLog.id)
                    .where(WearLog.recommendation_id == Recommendation.id)
                    .exists(),
                    RecommendationDecision.action.in_(("accepted", "replaced")),
                    RecommendationDecision.selected_fragrance_id.in_(
                        [item.fragrance_id for item in owned]
                    ),
                )
                .order_by(Recommendation.created_at.desc())
            ):
                if row.context_key is not None:
                    accepted_by_key.setdefault(row.context_key, row)
        pending = [c for c in contexts if c.context_key not in accepted_by_key]
        if owned and pending:
            self._load_history(user_id, pending)
        for context in contexts if owned else []:
            accepted = accepted_by_key.get(context.context_key)
            if accepted:
                response = self._response(user_id, accepted)
            if not accepted:
                response = self._generate(
                    user_id, context, owned, planned=planned if days > 1 else None
                )
            recommendations.append(response)
            planned[response.fragrance.id] = planned.get(response.fragrance.id, 0) + 1
        if (
            days > 1
            and recommendations
            and len({row.fragrance.id for row in recommendations}) < len(recommendations)
        ):
            gaps.append(
                "Some fragrances repeat to balance your collection size and contextual fit."
            )
        if recommendations and len({item.fragrance_id for item in owned}) > 1:
            self._attach_blends(user_id, recommendations, collection)
        finished_at = timer.monotonic()
        diagnostic_logger.info(
            format_runtime_event(
                "wear_plan_timing",
                "INFO",
                days=days,
                owned_count=len(owned),
                context_count=len(contexts),
                load_ms=round((loaded_at - plan_started) * 1000),
                events_ms=round((events_at - loaded_at) * 1000),
                contexts_ms=round((contexts_at - events_at) * 1000),
                generate_ms=round((finished_at - contexts_at) * 1000),
                inputs_ms=round(self._inputs_ms),
                total_ms=round((finished_at - plan_started) * 1000),
            )
        )
        return WearRecommendationPlan(
            timezone=str(zone), local_date=today, recommendations=recommendations, gaps=gaps
        )

    def _attach_blends(
        self,
        user_id: UUID,
        recommendations: list[WearRecommendationResponse],
        collection: list[UserCollectionItem],
    ) -> None:
        """Offer each pick a researched blend, varied across the plan.

        The blend is anchored on the pick, steered by the day's weather and daypart, and
        scored with the same pairing knowledge as the Blend Studio. Each blend appears once
        per plan when an alternative exists, so the week rotates blends as well as scents.
        Weak blends are left out rather than pushed.
        """
        layering = LayeringService(LayeringRepository(self.session))
        preloaded = layering.preload(user_id, self._taste_profile(user_id), collection=collection)
        used: set[tuple[str, ...]] = set()
        by_anchor = {}
        for response in recommendations:
            key = (response.fragrance.id, blend_goal(response.context))
            if key not in by_anchor:
                by_anchor[key] = layering.stack_suggestions(
                    user_id,
                    anchor_id=response.fragrance.id,
                    goal=cast(LayeringGoal, blend_goal(response.context)),
                    limit=6,
                    preloaded=preloaded,
                )
            suggestions = by_anchor[key]
            fresh = [
                stack
                for stack in suggestions
                if tuple(sorted(str(item.fragrance.id) for item in stack.items)) not in used
            ]
            candidates = fresh or suggestions
            pick = candidates[0] if candidates else None
            if pick is None or pick.score_percent < MIN_BLEND_PERCENT:
                continue
            used.add(tuple(sorted(str(item.fragrance.id) for item in pick.items)))
            response.blend = pick

    def _forget_request_state(self) -> None:
        """Drop per-request memoized reads so a reused service never sees stale data."""
        self._builder = RecommendationContextBuilder(self.session, clock=self.clock)
        self._history.clear()
        self._rejects.clear()
        self._profiles.clear()
        self._owned_ids.clear()
        self._too_strong_ids.clear()

    def today(self, user_id: UUID) -> WearRecommendationPlan:
        self._forget_request_state()
        return self._plan(user_id, 1)

    def week(self, user_id: UUID) -> WearRecommendationPlan:
        self._forget_request_state()
        return self._plan(user_id, 7)

    def preview(
        self, user_id: UUID, request: RecommendationPreviewRequest
    ) -> WearRecommendationResponse:
        self._forget_request_state()
        profile = self._taste_profile(user_id)
        owned = [
            item for item in self._owned(user_id) if item.fragrance_id not in profile.excluded_ids
        ]
        if not owned:
            raise unprocessable("collection_required", "Add an owned fragrance first")
        when = request.recommended_for or self.clock().replace(second=0, microsecond=0)
        payload = request.model_dump(mode="json")
        payload["recommended_for"] = when.isoformat()
        key = (
            "manual:"
            + hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()[:32]
        )
        context = self._context(user_id, when, source=request.source, key=key)
        changes = request.model_dump(exclude_none=True, exclude={"recommended_for", "source"})
        context = RecommendationContext.model_validate({**context.model_dump(), **changes})
        self._load_history(user_id, [context])
        return self._generate(user_id, context, owned)

    def _load_history(self, user_id: UUID, contexts: list[RecommendationContext]) -> None:
        """Fetch the union once. Each context still applies its own rolling cutoffs."""
        now = self.clock()
        first = min(max(c.recommended_for, now) for c in contexts)
        last = max(max(c.recommended_for, now) for c in contexts)
        wears = (
            select(WearLog, WearFeedback, UserCollectionItem.fragrance_id)
            .join(UserCollectionItem, UserCollectionItem.id == WearLog.collection_item_id)
            .outerjoin(WearFeedback, WearFeedback.wear_log_id == WearLog.id)
            .where(
                WearLog.user_id == user_id,
                UserCollectionItem.user_id == user_id,
                WearLog.worn_at.between(first - timedelta(days=365), last),
            )
        )
        for wear, feedback, fid in self.session.execute(wears):
            self._history.setdefault(fid, []).append((wear, feedback))
        rejected = (
            select(
                Recommendation.fragrance_id,
                Recommendation.context_data,
                Recommendation.recommended_for,
            )
            .join(
                RecommendationDecision,
                RecommendationDecision.recommendation_id == Recommendation.id,
            )
            .where(
                Recommendation.user_id == user_id,
                RecommendationDecision.user_id == user_id,
                RecommendationDecision.action == "rejected",
                Recommendation.recommended_for >= first - timedelta(days=30),
            )
        )
        for fid, data, when in self.session.execute(rejected):
            self._rejects.setdefault(fid, []).append((aware(when), data.get("occasion")))

    def _inputs(
        self, user_id: UUID, context: RecommendationContext, owned: list[UserCollectionItem]
    ) -> list[tuple[UserCollectionItem, CandidateInput]]:
        reference_time = max(context.recommended_for, self.clock())
        inputs = []
        # Unlike the rolling wear and rejection windows, this set is stable across a plan.
        if user_id not in self._too_strong_ids:
            self._too_strong_ids[user_id] = set(
                self.session.scalars(
                    select(RecommendationFeedback.fragrance_id).where(
                        RecommendationFeedback.user_id == user_id,
                        RecommendationFeedback.reason == "too_strong",
                    )
                )
            )
        strong_feedback = self._too_strong_ids[user_id]
        for item in owned:
            fragrance = item.fragrance
            rows = [
                (wear, feedback)
                for wear, feedback in self._history.get(fragrance.id, [])
                if reference_time - timedelta(days=365) <= aware(wear.worn_at) <= reference_time
            ]
            ratings = [
                feedback.rating
                for _, feedback in rows
                if feedback is not None and feedback.rating is not None
            ]
            same = [
                feedback.rating if feedback is not None and feedback.rating is not None else 3
                for wear, feedback in rows
                if context.occasion is not None and wear.occasion == context.occasion
            ]
            community = fragrance.community
            recent = max((aware(wear.worn_at) for wear, _ in rows), default=None)
            inputs.append(
                (
                    item,
                    CandidateInput(
                        fragrance_id=fragrance.id,
                        too_strong_count=int(fragrance.id in strong_feedback),
                        projection=item.custom_projection or fragrance.projection_level,
                        longevity=float(
                            item.custom_longevity
                            if item.custom_longevity is not None
                            else (fragrance.longevity_score or Decimal(0))
                        )
                        if item.custom_longevity is not None
                        or fragrance.longevity_score is not None
                        else None,
                        season_weights={
                            link.season: float(link.weight) for link in fragrance.seasons
                        },
                        occasion_weights={
                            link.occasion: float(link.weight) for link in fragrance.occasions
                        },
                        day_votes=community.day_votes if community else None,
                        night_votes=community.night_votes if community else None,
                        rating=item.user_rating,
                        feedback_rating=sum(ratings) / len(ratings) if ratings else None,
                        occasion_history_rating=sum(same) / len(same) if same else None,
                        days_since_wear=float(
                            int((reference_time - recent).total_seconds() / 86400)
                        )
                        if recent
                        else None,
                        wears_last_30_days=sum(
                            1
                            for wear, _ in rows
                            if aware(wear.worn_at) >= reference_time - timedelta(days=30)
                        ),
                        rejections=sum(
                            1
                            for when, occasion in self._rejects.get(fragrance.id, [])
                            if when >= reference_time - timedelta(days=30)
                            and occasion == context.occasion
                        ),
                    ),
                )
            )
        return inputs

    def _generate(
        self,
        user_id: UUID,
        context: RecommendationContext,
        owned: list[UserCollectionItem],
        *,
        planned: dict[UUID, int] | None = None,
    ) -> WearRecommendationResponse:
        started = timer.monotonic()
        preferences = self._preferences(user_id)
        profile = self._taste_profile(user_id)
        inputs_started = timer.monotonic()
        inputs = self._inputs(user_id, context, owned)
        self._inputs_ms += (timer.monotonic() - inputs_started) * 1000
        pref = {
            key: getattr(preferences, key) if preferences else None
            for key in (
                "preferred_projection",
                "preferred_longevity",
                "maximum_sprays",
                "preferred_occasion",
                "preferred_season",
            )
        }
        surface = "week" if planned is not None else "today"
        fingerprint_context = context.model_dump(mode="json")
        fingerprint_context["recommended_for"] = context.recommended_for.replace(
            minute=0, second=0, microsecond=0
        ).isoformat()
        if context.duration_minutes:
            fingerprint_context["duration_minutes"] = ((context.duration_minutes + 59) // 60) * 60
        fingerprint = hashlib.sha256(
            json.dumps(
                {
                    "context": fingerprint_context,
                    "preferences": pref,
                    "algorithm": WEAR_ALGORITHM_VERSION,
                    "taste_version": profile.version,
                    "ranking_config": ranking_configuration_version(surface),
                    "planned": {str(key): value for key, value in (planned or {}).items()},
                    "candidates": [
                        {
                            "item": str(item.id),
                            "name": item.fragrance.name,
                            "status": item.status,
                            "input": candidate.model_dump(mode="json"),
                        }
                        for item, candidate in inputs
                    ],
                },
                sort_keys=True,
                separators=(",", ":"),
                default=str,
            ).encode()
        ).hexdigest()
        statement = select(Recommendation).where(
            Recommendation.user_id == user_id,
            Recommendation.context_key == context.context_key,
            Recommendation.input_fingerprint == fingerprint,
            Recommendation.algorithm_version == WEAR_ALGORITHM_VERSION,
        )
        existing = self._lookup(user_id, statement)
        if existing is not None:
            return existing
        scores = [
            (
                item,
                score_candidate(
                    candidate,
                    context,
                    maximum_sprays=preferences.maximum_sprays if preferences else None,
                    preferred_projection=preferences.preferred_projection if preferences else None,
                    preferred_longevity=float(preferences.preferred_longevity)
                    if preferences and preferences.preferred_longevity is not None
                    else None,
                ),
            )
            for item, candidate in inputs
        ]
        for item, score in scores:
            taste = round(8 * profile.affinity(item.fragrance), 2)
            diversity = -(
                0
                if profile.variety == "familiar"
                else 18
                if profile.variety == "adventurous"
                else 12
            ) * (planned or {}).get(item.fragrance_id, 0)
            score.components.update(taste_affinity=taste, planned_rotation=float(diversity))
            score.score = round(max(0, min(100, score.score + taste + diversity)), 2)
            if taste > 0:
                score.reasons = [
                    "Fits your explicit preferences and rated scent profile",
                    *score.reasons,
                ][:3]
            elif taste < 0:
                score.warnings.append("Some profile signals conflict with your recorded taste.")
        scores.sort(
            key=lambda pair: (
                -pair[1].score,
                pair[0].fragrance.name.casefold(),
                str(pair[0].fragrance_id),
                str(pair[0].id),
            )
        )
        # A fragrance may have a bottle and a decant. Rank the fragrance once.
        distinct = []
        seen: set[UUID] = set()
        for pair in scores:
            if pair[0].fragrance_id not in seen:
                distinct.append(pair)
                seen.add(pair[0].fragrance_id)
        item, best = distinct[0]
        ranking = rerank(
            self.session,
            user_id,
            surface=surface,
            candidates=[
                {
                    "candidate_id": str(item.fragrance_id),
                    "baseline_score": score.score,
                    "evidence": {
                        "name": item.fragrance.name,
                        "reasons": score.reasons,
                        "warnings": score.warnings,
                        "components": score.components,
                        "taste_fit": profile.affinity(item.fragrance),
                    },
                }
                for item, score in distinct
            ],
            context={
                **context.model_dump(mode="json"),
                "taste_features": profile.ranking_features,
                "variety_preference": profile.variety,
            },
            version=profile.version,
        )
        by_id = {str(item.fragrance_id): (item, score) for item, score in distinct}
        distinct = [by_id[key] for key in ranking.ordered_ids]
        item, best = distinct[0]
        # Atomic insert avoids two savepoint round trips for every new day.
        insert = sqlite_insert if self.session.get_bind().dialect.name == "sqlite" else pg_insert
        new_record = insert(Recommendation).values(
            user_id=user_id,
            recommended_for=context.recommended_for,
            context=context.occasion or "open_day",
            context_key=context.context_key,
            calendar_event_id=context.calendar_event_id,
            input_fingerprint=fingerprint,
            context_data=context.model_dump(mode="json"),
            fragrance_id=item.fragrance_id,
            score=Decimal(str(best.score)),
            score_components=best.components,
            evidence_coverage=best.evidence_coverage,
            recommended_sprays=best.sprays,
            reasons=best.reasons,
            warnings=best.warnings,
            algorithm_version=WEAR_ALGORITHM_VERSION,
        )
        record = self.session.scalar(
            new_record.on_conflict_do_nothing(
                index_elements=["user_id", "context_key", "input_fingerprint", "algorithm_version"]
            ).returning(Recommendation)
        )
        if record is None:
            # Another transaction committed the same plan while we ranked it.
            return self._response(user_id, self.session.scalars(statement).one())
        candidates: list[
            tuple[
                RecommendationCandidate,
                Fragrance,
                RecommendationDecision | None,
                RecommendationChoice | None,
            ]
        ] = []
        for rank, (candidate_item, score) in enumerate(distinct, 1):
            candidate = RecommendationCandidate(
                recommendation_id=record.id,
                fragrance_id=candidate_item.fragrance_id,
                rank=rank,
                score=Decimal(str(score.score)),
                score_components=score.components,
                guidance={
                    "recommended_sprays": score.sprays,
                    "evidence_coverage": score.evidence_coverage,
                    "reasons": score.reasons,
                    "warnings": score.warnings,
                    "generation_mode": ranking.generation_mode,
                    "model_version": ranking.model_version,
                    "profile_version": profile.version,
                    "ai_reasons": ranking.explanations.get(str(candidate_item.fragrance_id), []),
                },
            )

            self.session.add(candidate)
            candidates.append((candidate, candidate_item.fragrance, None, None))
        self.session.flush()
        diagnostic_logger.info(
            format_runtime_event(
                "wear_recommendation_generated",
                "INFO",
                algorithm_version=WEAR_ALGORITHM_VERSION,
                context_type=context.source,
                candidate_count=len(distinct),
                selected_fragrance_id=str(record.fragrance_id),
                score=float(record.score),
                evidence_coverage=float(record.evidence_coverage),
                generation_mode=ranking.generation_mode,
                planned_repeat=bool((planned or {}).get(record.fragrance_id, 0)),
                elapsed_ms=round((timer.monotonic() - started) * 1000),
            )
        )
        return self._render(user_id, record, candidates)

    def get(self, user_id: UUID, recommendation_id: UUID, *, lock: bool = False) -> Recommendation:
        statement = select(Recommendation).where(
            Recommendation.id == recommendation_id, Recommendation.user_id == user_id
        )
        if lock:
            statement = statement.with_for_update()
        record = self.session.scalar(statement)
        if record is None:
            raise not_found("Recommendation not found")
        return record

    def _response(self, user_id: UUID, record: Recommendation) -> WearRecommendationResponse:
        result = self._lookup(user_id, select(Recommendation).where(Recommendation.id == record.id))
        if result is None:
            raise not_found("Recommendation not found")
        return result

    def _lookup(
        self, user_id: UUID, statement: Select[tuple[Recommendation]]
    ) -> WearRecommendationResponse | None:
        """Load one unique plan entry and its ranked alternatives in one round trip."""
        rows = (
            self.session.execute(
                statement.add_columns(
                    RecommendationCandidate, Fragrance, RecommendationDecision, RecommendationChoice
                )
                .select_from(Recommendation)
                .join(
                    RecommendationCandidate,
                    RecommendationCandidate.recommendation_id == Recommendation.id,
                )
                .outerjoin(
                    RecommendationChoice,
                    RecommendationChoice.recommendation_id
                    == RecommendationCandidate.recommendation_id,
                )
                .join(Fragrance, Fragrance.id == RecommendationCandidate.fragrance_id)
                # At most one decision per recommendation. Keep undecided candidates.
                .outerjoin(
                    RecommendationDecision,
                    (
                        RecommendationDecision.recommendation_id
                        == RecommendationCandidate.recommendation_id
                    )
                    & (RecommendationDecision.user_id == user_id),
                )
                .where(Recommendation.user_id == user_id)
                .options(
                    joinedload(Fragrance.brand),
                    joinedload(Fragrance.accord_links).joinedload(FragranceAccord.accord),
                )
                .order_by(RecommendationCandidate.rank)
            )
            .unique()
            .all()
        )
        if not rows:
            return None
        return self._render(user_id, rows[0][0], [(c, f, d, choice) for _, c, f, d, choice in rows])

    def _render(
        self,
        user_id: UUID,
        record: Recommendation,
        candidates: list[
            tuple[
                RecommendationCandidate,
                Fragrance,
                RecommendationDecision | None,
                RecommendationChoice | None,
            ]
        ],
    ) -> WearRecommendationResponse:
        results = [
            WearRecommendationCandidate.model_validate(
                {
                    "fragrance": to_fragrance_summary(fragrance),
                    "score": float(candidate.score),
                    "score_components": candidate.score_components,
                    **candidate.guidance,
                }
            )
            for candidate, fragrance, _, _ in candidates
        ]
        decision = candidates[0][2]
        response = WearRecommendationResponse(
            **results[0].model_dump(),
            id=record.id,
            canonical_fragrance_id=record.fragrance_id,
            generation_mode=str(candidates[0][0].guidance.get("generation_mode", "baseline")),
            model_version=candidates[0][0].guidance.get("model_version"),
            profile_version=candidates[0][0].guidance.get("profile_version"),
            context_key=record.context_key or "legacy",
            recommended_for=aware(record.recommended_for),
            context=RecommendationContext.model_validate(record.context_data),
            algorithm_version=record.algorithm_version,
            alternatives=results[1:],
            decision=RecommendationDecisionResponse.model_validate(
                {"action": decision.action, "selected_fragrance_id": decision.selected_fragrance_id}
            )
            if decision
            else None,
        )
        return RecommendationChoiceService(self.session).current(
            user_id,
            response,
            loaded_choice=candidates[0][3],
            owned_ids=self._owned_fragrance_ids(user_id),
            excluded_ids=self._taste_profile(user_id).excluded_ids,
        )

    def decide(
        self, user_id: UUID, recommendation_id: UUID, request: RecommendationDecisionRequest
    ) -> RecommendationDecisionResponse:
        self._forget_request_state()
        record = self.get(user_id, recommendation_id, lock=True)
        selected = request.selected_fragrance_id
        if request.action == "replaced" and selected is None:
            raise unprocessable("fragrance_required", "Choose your replacement fragrance")
        if request.action == "accepted":
            selected = selected or record.fragrance_id
            if selected != record.fragrance_id:
                raise unprocessable(
                    "replacement_required", "Use replaced for an alternative fragrance"
                )
        if selected is not None and not any(
            item.fragrance_id == selected for item in self._owned(user_id)
        ):
            raise not_found("Owned fragrance not found")
        if selected is not None:
            allowed = self.session.scalar(
                select(RecommendationCandidate.id).where(
                    RecommendationCandidate.recommendation_id == recommendation_id,
                    RecommendationCandidate.fragrance_id == selected,
                )
            )
            profile = TasteProfileService(self.session).for_user(user_id)
            if allowed is None or selected in profile.excluded_ids:
                raise unprocessable(
                    "batch_changed", "Refresh recommendations before choosing this fragrance"
                )
        statement = select(RecommendationDecision).where(
            RecommendationDecision.user_id == user_id,
            RecommendationDecision.recommendation_id == record.id,
        )
        decision = self.session.scalar(statement)
        if decision is None:
            decision = RecommendationDecision(
                user_id=user_id, recommendation_id=record.id, action=request.action
            )
            self.session.add(decision)
        decision.action = request.action
        decision.selected_fragrance_id = selected
        if selected is not None and request.action in {"accepted", "replaced"}:
            choice = self.session.get(RecommendationChoice, recommendation_id)
            if choice is None:
                choice = RecommendationChoice(
                    recommendation_id=recommendation_id,
                    selected_fragrance_id=selected,
                    seen_ids=list(dict.fromkeys([str(record.fragrance_id), str(selected)])),
                )
                self.session.add(choice)
            else:
                choice.selected_fragrance_id = selected
                choice.seen_ids = list(dict.fromkeys([*choice.seen_ids, str(selected)]))
        self.session.flush()
        return RecommendationDecisionResponse(action=request.action, selected_fragrance_id=selected)

    def wear(
        self, user_id: UUID, recommendation_id: UUID, request: RecommendationWearRequest
    ) -> WearLogResponse:
        self._forget_request_state()
        record = self.get(user_id, recommendation_id)
        selected = request.selected_fragrance_id or record.fragrance_id
        item = next((item for item in self._owned(user_id) if item.fragrance_id == selected), None)
        if item is None:
            raise not_found("Owned fragrance not found")
        context = RecommendationContext.model_validate(record.context_data)
        guidance = self.session.scalar(
            select(RecommendationCandidate).where(
                RecommendationCandidate.recommendation_id == record.id,
                RecommendationCandidate.fragrance_id == selected,
            )
        )
        sprays = request.sprays or (
            int(str(guidance.guidance["recommended_sprays"]))
            if guidance
            else record.recommended_sprays
        )
        entry = WearLog(
            user_id=user_id,
            collection_item_id=item.id,
            recommendation_id=record.id,
            worn_at=request.worn_at or self.clock(),
            sprays=sprays,
            occasion=request.occasion or context.occasion,
            setting=request.setting or context.setting,
            notes=request.notes,
        )
        self.session.add(entry)
        self.session.flush()
        self.decide(
            user_id,
            record.id,
            RecommendationDecisionRequest(
                action="accepted" if selected == record.fragrance_id else "replaced",
                selected_fragrance_id=selected,
            ),
        )
        return WearLogResponse(
            id=entry.id,
            collection_item_id=item.id,
            fragrance_id=selected,
            fragrance_name=item.fragrance.name,
            brand_name=item.fragrance.brand.name,
            worn_at=entry.worn_at,
            sprays=entry.sprays,
            occasion=entry.occasion,
            setting=entry.setting,
            notes=entry.notes,
            recommendation_id=record.id,
        )
