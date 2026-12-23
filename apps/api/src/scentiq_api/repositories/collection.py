"""Collection access. Every method takes the authenticated user id and filters on it."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from scentiq_api.models import (
    Fragrance,
    FragranceAccord,
    FragranceSeason,
    UserCollectionItem,
    WearLog,
)


class CollectionRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def list_for_user(self, user_id: UUID) -> list[UserCollectionItem]:
        statement = (
            select(UserCollectionItem)
            .where(UserCollectionItem.user_id == user_id)
            .join(UserCollectionItem.fragrance)
            .options(
                joinedload(UserCollectionItem.fragrance).joinedload(Fragrance.brand),
                joinedload(UserCollectionItem.fragrance)
                .selectinload(Fragrance.accord_links)
                .joinedload(FragranceAccord.accord),
            )
            .order_by(Fragrance.name)
        )
        return list(self._session.scalars(statement))

    def wear_totals(
        self, user_id: UUID, item_id: UUID | None = None
    ) -> dict[UUID, tuple[int, datetime]]:
        """How often each item was worn, and when last. Items never worn are left out."""
        statement = (
            select(WearLog.collection_item_id, func.count(), func.max(WearLog.worn_at))
            .where(WearLog.user_id == user_id)
            .group_by(WearLog.collection_item_id)
        )
        if item_id is not None:
            statement = statement.where(WearLog.collection_item_id == item_id)
        return {item: (count, last) for item, count, last in self._session.execute(statement)}

    def best_seasons(self, user_id: UUID) -> dict[UUID, str]:
        """The season each of the member's fragrances suits most, by fragrance."""
        statement = (
            select(FragranceSeason.fragrance_id, FragranceSeason.season)
            .join(
                UserCollectionItem,
                UserCollectionItem.fragrance_id == FragranceSeason.fragrance_id,
            )
            .where(UserCollectionItem.user_id == user_id, FragranceSeason.weight > 0)
            .order_by(FragranceSeason.weight, FragranceSeason.season)
        )
        # Strongest last, so it is the one that stays.
        return {fragrance: season for fragrance, season in self._session.execute(statement)}

    def get_for_user(self, user_id: UUID, item_id: UUID) -> UserCollectionItem | None:
        """Ownership is part of the predicate, so another user's id yields None."""
        statement = (
            select(UserCollectionItem)
            .where(
                UserCollectionItem.id == item_id,
                UserCollectionItem.user_id == user_id,
            )
            .options(
                joinedload(UserCollectionItem.fragrance).joinedload(Fragrance.brand),
            )
        )
        return self._session.scalar(statement)

    def find_existing(self, user_id: UUID, fragrance_id: UUID) -> UserCollectionItem | None:
        statement = select(UserCollectionItem).where(
            UserCollectionItem.user_id == user_id,
            UserCollectionItem.fragrance_id == fragrance_id,
        )
        return self._session.scalar(statement)

    def add(self, item: UserCollectionItem) -> UserCollectionItem:
        self._session.add(item)
        self._session.flush()
        return item

    def apply_changes(
        self, item: UserCollectionItem, changes: dict[str, Any]
    ) -> UserCollectionItem:
        for field, value in changes.items():
            setattr(item, field, value)
        self._session.flush()
        return item
