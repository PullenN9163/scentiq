"""Record implicit interaction events; taste folds them in when it is next derived."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import get_args
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from scentiq_api.models import Fragrance
from scentiq_api.models.learning import InteractionEvent
from scentiq_api.repositories import HybridJobRepository
from scentiq_api.repositories.layering import LayeringRepository
from scentiq_api.schemas.events import InteractionEventBatch, InteractionEventResult
from scentiq_api.schemas.layering import LayeringGoal, LayeringMode

_CONTEXT_VALUES = {
    "mode": frozenset(get_args(LayeringMode)),
    "goal": frozenset((*get_args(LayeringGoal), "none")),
}
DISCOVER_OPEN = "discover_open"
DAILY_OPEN_LIMIT = 12


class EventService:
    def __init__(self, session: Session) -> None:
        self._session = session
        self._layering = LayeringRepository(session)

    def record(self, user_id: UUID, batch: InteractionEventBatch) -> InteractionEventResult:
        stored = 0
        opens = {
            event.fragrance_ids[0]
            for event in batch.events
            if event.event_type == DISCOVER_OPEN
            and event.subject_type == "fragrance"
            and len(event.fragrance_ids) == 1
            and not event.context
            and event.rating is None
        }
        for event in batch.events:
            if event.event_type == DISCOVER_OPEN:
                continue
            # Only fragrances in the member's own collection are kept.
            owned = (
                {item.id for item in self._layering.owned_pair(user_id, set(event.fragrance_ids))}
                if event.fragrance_ids
                else set()
            )
            self._session.add(
                InteractionEvent(
                    user_id=user_id,
                    event_type=event.event_type,
                    subject_type=event.subject_type,
                    fragrance_ids=[str(item) for item in event.fragrance_ids if item in owned],
                    context={
                        key: value
                        for key, value in event.context.items()
                        if key in _CONTEXT_VALUES and value in _CONTEXT_VALUES[key]
                    },
                )
            )
            stored += 1
        if opens:
            stored += self._record_discover_opens(user_id, opens)
        self._session.flush()
        return InteractionEventResult(recorded=stored)

    def _record_discover_opens(self, user_id: UUID, ids: set[UUID]) -> int:
        shared = list(
            self._session.scalars(
                select(Fragrance.id)
                .where(Fragrance.id.in_(ids), Fragrance.owner_user_id.is_(None))
                .order_by(Fragrance.id)
            )
        )
        if not shared:
            return 0
        # Serialize per-member deduplication and cache invalidation with other
        # recommendation-state updates, without enqueuing a worker job per view.
        state = HybridJobRepository(self._session).state_for_update(user_id)
        previous = list(
            self._session.scalars(
                select(InteractionEvent.fragrance_ids)
                .where(
                    InteractionEvent.user_id == user_id,
                    InteractionEvent.event_type == DISCOVER_OPEN,
                    InteractionEvent.created_at >= datetime.now(UTC) - timedelta(hours=24),
                )
                .limit(DAILY_OPEN_LIMIT)
            )
        )
        seen = {value for row in previous for value in row}
        accepted = [str(value) for value in shared if str(value) not in seen][
            : DAILY_OPEN_LIMIT - len(previous)
        ]
        for value in accepted:
            self._session.add(
                InteractionEvent(
                    user_id=user_id,
                    event_type=DISCOVER_OPEN,
                    subject_type="fragrance",
                    fragrance_ids=[value],
                    context={},
                )
            )
        if accepted:
            state.input_version += 1
        return len(accepted)
