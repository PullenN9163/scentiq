from __future__ import annotations

from datetime import UTC, datetime
from typing import NamedTuple
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from scentiq_api.models import (
    AsyncJob,
    RecommendationSnapshot,
    RecommendationState,
    User,
    WearLog,
    WeatherSnapshot,
)
from scentiq_api.models.layer_stacks import LayerStack, LayerStackWear
from scentiq_api.models.learning import InteractionEvent
from scentiq_api.models.planning import CalendarConnection


class WearCacheVersion(NamedTuple):
    input_version: int
    updated_at: datetime | None
    wears: int
    stacks: int
    stack_updated_at: datetime | None
    stack_wears: int
    interactions: int
    weather_at: datetime | None
    has_calendar: bool


class HybridJobRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def state_for_update(self, user_id: UUID) -> RecommendationState:
        # The user row exists before recommendation state and gives first-use
        # invalidations a stable row to serialize on as well.
        # PostgreSQL NO KEY UPDATE serializes creators while remaining compatible
        # with the foreign-key KEY SHARE locks acquired by recommendation writes.
        self._session.execute(
            select(User.id).where(User.id == user_id).with_for_update(key_share=True)
        ).one()
        state = self._session.scalar(
            select(RecommendationState)
            .where(RecommendationState.user_id == user_id)
            .with_for_update()
        )
        if state is None:
            state = RecommendationState(user_id=user_id, input_version=0)
            self._session.add(state)
            self._session.flush()
        return state

    def job_by_key(self, idempotency_key: str) -> AsyncJob | None:
        return self._session.scalar(
            select(AsyncJob).where(AsyncJob.idempotency_key == idempotency_key)
        )

    def add_job(self, job: AsyncJob) -> AsyncJob:
        self._session.add(job)
        self._session.flush()
        return job

    def get_job(self, job_id: UUID) -> AsyncJob | None:
        return self._session.get(AsyncJob, job_id)

    def add_snapshot(self, snapshot: RecommendationSnapshot) -> RecommendationSnapshot:
        self._session.add(snapshot)
        self._session.flush()
        return snapshot

    def snapshot_for_job(self, job_id: UUID) -> RecommendationSnapshot | None:
        return self._session.scalar(
            select(RecommendationSnapshot).where(RecommendationSnapshot.source_job_id == job_id)
        )

    def latest_snapshot(self, user_id: UUID) -> RecommendationSnapshot | None:
        return self._session.scalar(
            select(RecommendationSnapshot)
            .where(RecommendationSnapshot.user_id == user_id)
            .order_by(
                RecommendationSnapshot.input_version.desc(),
                RecommendationSnapshot.created_at.desc(),
            )
            .limit(1)
        )

    def wear_cache_version(self, user_id: UUID) -> WearCacheVersion:
        """Read all signals in one snapshot, including writes outside hybrid jobs."""
        row = self._session.execute(
            select(
                func.coalesce(RecommendationState.input_version, 0),
                RecommendationState.updated_at,
                select(func.count())
                .select_from(WearLog)
                .where(WearLog.user_id == user_id)
                .scalar_subquery(),
                select(func.count())
                .select_from(LayerStack)
                .where(LayerStack.user_id == user_id)
                .scalar_subquery(),
                select(func.max(LayerStack.updated_at))
                .where(LayerStack.user_id == user_id)
                .scalar_subquery(),
                select(func.count())
                .select_from(LayerStackWear)
                .where(LayerStackWear.user_id == user_id)
                .scalar_subquery(),
                select(func.count())
                .select_from(InteractionEvent)
                .where(
                    InteractionEvent.user_id == user_id,
                    InteractionEvent.event_type.in_(
                        ("like", "dislike", "stack_save", "stack_discard", "stack_wear")
                    ),
                )
                .scalar_subquery(),
                select(func.max(WeatherSnapshot.fetched_at))
                .where(WeatherSnapshot.user_id == user_id)
                .scalar_subquery(),
                select(CalendarConnection.id).where(CalendarConnection.user_id == user_id).exists(),
            )
            .select_from(User)
            .outerjoin(RecommendationState, RecommendationState.user_id == User.id)
            .where(User.id == user_id)
        ).one()
        return WearCacheVersion(*row)

    def invalidate_wear_cache(self, user_id: UUID) -> None:
        """Invalidate all replicas in the action transaction without enqueueing a hybrid job."""
        self.state_for_update(user_id).updated_at = datetime.now(UTC)

    def current_input_version(self, user_id: UUID) -> int:
        return (
            self._session.scalar(
                select(RecommendationState.input_version).where(
                    RecommendationState.user_id == user_id
                )
            )
            or 0
        )
