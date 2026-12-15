"""Authenticated wear intelligence, separate from discovery/layering snapshots."""

from collections.abc import Callable, Generator
from datetime import UTC, datetime
from threading import Lock
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends
from sqlalchemy.orm import Session

from scentiq_api.auth import AuthenticatedUser, CurrentUserDependency
from scentiq_api.database import mark_response_cache_hit
from scentiq_api.repositories import HybridJobRepository
from scentiq_api.schemas.wear import WearLogResponse
from scentiq_api.schemas.wear_recommendations import (
    RecommendationDecisionRequest,
    RecommendationDecisionResponse,
    RecommendationFeedbackRequest,
    RecommendationFeedbackResponse,
    RecommendationNextRequest,
    RecommendationPreviewRequest,
    RecommendationWearRequest,
    WearRecommendationPlan,
    WearRecommendationResponse,
)
from scentiq_api.services.recommendation_choices import RecommendationChoiceService
from scentiq_api.services.ttl_cache import TtlLruCache
from scentiq_api.services.wear_recommendations import WearRecommendationService

# Each replica stores plans locally. A shared database revision changes with
# member actions, so a request routed to another replica sees the same invalidation.
_TODAY_CACHE: TtlLruCache[WearRecommendationPlan] = TtlLruCache(max_entries=64, ttl_seconds=60)
_WEEK_CACHE: TtlLruCache[WearRecommendationPlan] = TtlLruCache(max_entries=64, ttl_seconds=120)
_WARM_LOCK = Lock()
_WARMING: set[UUID] = set()
# Reserve most pool capacity for foreground requests during simultaneous Today loads.
_MAX_WARMERS = 2


def _plan_key(user_id: UUID, version: object) -> tuple[object, ...]:
    # Quarter-hour boundaries also cover fractional UTC offsets at local midnight.
    now = datetime.now(UTC)
    return (user_id, now.date(), now.hour, now.minute // 15, version)


def _warm_week(get_session: Callable[[], Generator[Session]], user_id: UUID) -> None:
    """Build the week plan after Today has answered, so opening Week finds it ready."""
    with _WARM_LOCK:
        if user_id in _WARMING or len(_WARMING) >= _MAX_WARMERS:
            return
        _WARMING.add(user_id)
    try:
        sessions = get_session()
        session = next(sessions)
        try:
            version = HybridJobRepository(session).wear_cache_version(user_id)
            if version.has_calendar:
                return
            key = _plan_key(user_id, version)
            if _WEEK_CACHE.get(key) is None:
                result = WearRecommendationService(session).week(user_id)
                session.commit()
                _WEEK_CACHE.put(key, result)
        finally:
            sessions.close()
    except Exception:  # warming is best effort; the Week page computes it itself if this fails
        return
    finally:
        with _WARM_LOCK:
            _WARMING.discard(user_id)


def create_wear_recommendations_router(
    get_session: object,
    current_user: CurrentUserDependency,
    refresh_context: Callable[[Session, UUID], None] | None = None,
) -> APIRouter:
    router = APIRouter(prefix="/recommendations", tags=["wear-recommendations"])

    @router.get("/today", response_model=WearRecommendationPlan)
    def today(
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
        background: BackgroundTasks,
        warm_week: bool = True,
    ) -> WearRecommendationPlan:
        version = HybridJobRepository(session).wear_cache_version(user.user_id)
        key = _plan_key(user.user_id, version)
        # A calendar event can start or end inside a cache interval.
        result = None if version.has_calendar else _TODAY_CACHE.get(key)
        if result is None:
            if refresh_context:
                refresh_context(session, user.user_id)
            result = WearRecommendationService(session).today(user.user_id)
            session.commit()
            if not version.has_calendar:
                _TODAY_CACHE.put(key, result)
        else:
            mark_response_cache_hit()
        if warm_week and not version.has_calendar and _WEEK_CACHE.get(key) is None:
            background.add_task(_warm_week, get_session, user.user_id)  # type: ignore[arg-type]
        return result

    @router.get("/week", response_model=WearRecommendationPlan)
    def week(
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> WearRecommendationPlan:
        version = HybridJobRepository(session).wear_cache_version(user.user_id)
        key = _plan_key(user.user_id, version)
        cached = None if version.has_calendar else _WEEK_CACHE.get(key)
        if cached is not None:
            mark_response_cache_hit()
            return cached
        if refresh_context:
            refresh_context(session, user.user_id)
        result = WearRecommendationService(session).week(user.user_id)
        session.commit()
        if not version.has_calendar:
            _WEEK_CACHE.put(key, result)
        return result

    @router.post("/preview", response_model=WearRecommendationResponse)
    def preview(
        payload: RecommendationPreviewRequest,
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> WearRecommendationResponse:
        if refresh_context:
            refresh_context(session, user.user_id)
        result = WearRecommendationService(session).preview(user.user_id, payload)
        session.commit()
        return result

    @router.post("/{recommendation_id}/decision", response_model=RecommendationDecisionResponse)
    def decision(
        recommendation_id: UUID,
        payload: RecommendationDecisionRequest,
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> RecommendationDecisionResponse:
        result = WearRecommendationService(session).decide(user.user_id, recommendation_id, payload)
        HybridJobRepository(session).invalidate_wear_cache(user.user_id)
        session.commit()
        return result

    @router.post("/{recommendation_id}/wear", response_model=WearLogResponse)
    def wear(
        recommendation_id: UUID,
        payload: RecommendationWearRequest,
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> WearLogResponse:
        result = WearRecommendationService(session).wear(user.user_id, recommendation_id, payload)
        HybridJobRepository(session).invalidate_wear_cache(user.user_id)
        session.commit()
        return result

    @router.post("/{recommendation_id}/next", response_model=WearRecommendationResponse)
    def next_option(
        recommendation_id: UUID,
        payload: RecommendationNextRequest,
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> WearRecommendationResponse:
        result = RecommendationChoiceService(session).next(user.user_id, recommendation_id, payload)
        HybridJobRepository(session).invalidate_wear_cache(user.user_id)
        session.commit()
        return result

    @router.post("/{recommendation_id}/feedback", response_model=RecommendationFeedbackResponse)
    def feedback(
        recommendation_id: UUID,
        payload: RecommendationFeedbackRequest,
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> RecommendationFeedbackResponse:
        result = RecommendationChoiceService(session).feedback(
            user.user_id, recommendation_id, payload
        )
        HybridJobRepository(session).invalidate_wear_cache(user.user_id)
        session.commit()
        return result

    return router
