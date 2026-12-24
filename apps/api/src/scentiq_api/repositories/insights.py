"""Aggregate reads backing collection insights.

These are deliberately a handful of grouped queries rather than one wide join,
so a user with many wear logs does not multiply catalog rows.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import cast
from uuid import UUID

from sqlalchemy import Row, func, select, true
from sqlalchemy.orm import Load, Session, selectinload
from sqlalchemy.sql.selectable import Subquery

from scentiq_api.models import (
    Accord,
    Brand,
    CalendarConnection,
    Fragrance,
    FragranceAccord,
    FragranceOccasion,
    FragranceOffer,
    FragranceSeason,
    User,
    UserCollectionItem,
    UserPreference,
    WearLog,
)
from scentiq_api.models.prices import is_current
from scentiq_api.repositories.fragrances import _catalog_options


@dataclass(frozen=True)
class Headline:
    total_items: int
    owned_items: int
    wishlist_items: int
    retired_items: int
    price_total: Decimal | None
    priced_items: int
    average_rating: float | None
    rated_items: int
    custom_items: int
    total_wears: int
    recent_wears: int
    distinct_worn: int


def _headline(user_id: UUID, since: datetime) -> Subquery:
    # Each aggregate returns exactly one row, even for an empty account.
    # Joining after aggregation prevents multiple wears from multiplying prices.
    items = (
        select(
            func.count(UserCollectionItem.id).label("total_items"),
            func.count(UserCollectionItem.id)
            .filter(UserCollectionItem.status == "owned")
            .label("owned_items"),
            func.count(UserCollectionItem.id)
            .filter(UserCollectionItem.status == "wishlist")
            .label("wishlist_items"),
            func.count(UserCollectionItem.id)
            .filter(UserCollectionItem.status.in_(("finished", "sold")))
            .label("retired_items"),
            func.sum(UserCollectionItem.purchase_price).label("price_total"),
            func.count(UserCollectionItem.purchase_price).label("priced_items"),
            func.avg(UserCollectionItem.user_rating).label("average_rating"),
            func.count(UserCollectionItem.user_rating).label("rated_items"),
            func.count(Fragrance.owner_user_id).label("custom_items"),
        )
        .select_from(UserCollectionItem)
        .join(Fragrance, Fragrance.id == UserCollectionItem.fragrance_id)
        .where(UserCollectionItem.user_id == user_id)
        .subquery()
    )
    wears = (
        select(
            func.count(WearLog.id).label("total_wears"),
            func.count(WearLog.id).filter(WearLog.worn_at >= since).label("recent_wears"),
            func.count(func.distinct(UserCollectionItem.fragrance_id)).label("distinct_worn"),
        )
        .select_from(WearLog)
        .join(UserCollectionItem, UserCollectionItem.id == WearLog.collection_item_id)
        .where(WearLog.user_id == user_id)
        .subquery()
    )
    return select(items, wears).select_from(items.join(wears, true())).subquery()


class InsightsRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def owned_items(self, user_id: UUID) -> list[UserCollectionItem]:
        return list(
            self._session.scalars(
                select(UserCollectionItem)
                .where(UserCollectionItem.user_id == user_id, UserCollectionItem.status == "owned")
                .options(
                    selectinload(UserCollectionItem.fragrance).options(
                        *cast(tuple[Load, ...], _catalog_options())
                    )
                )
                .order_by(UserCollectionItem.id)
            )
        )

    def offers(self, fragrance_ids: set[UUID]) -> dict[UUID, list[FragranceOffer]]:
        found: defaultdict[UUID, list[FragranceOffer]] = defaultdict(list)
        if fragrance_ids:
            for offer in self._session.scalars(
                select(FragranceOffer).where(FragranceOffer.fragrance_id.in_(fragrance_ids))
            ):
                if is_current(offer.seen_at):
                    found[offer.fragrance_id].append(offer)
        return found

    def item_wear_history(self, user_id: UUID) -> dict[UUID, tuple[int, datetime]]:
        rows = self._session.execute(
            select(WearLog.collection_item_id, func.count(WearLog.id), func.max(WearLog.worn_at))
            .where(WearLog.user_id == user_id)
            .group_by(WearLog.collection_item_id)
        ).all()
        return {item_id: (count, last) for item_id, count, last in rows}

    def occasion_behavior(self, user_id: UUID) -> list[tuple[str, int]]:
        rows = self._session.execute(
            select(WearLog.occasion, func.count(WearLog.id))
            .where(WearLog.user_id == user_id, WearLog.occasion.is_not(None))
            .group_by(WearLog.occasion)
            .order_by(func.count(WearLog.id).desc())
        ).all()
        return [(label, count) for label, count in rows if label is not None]

    def headline(self, user_id: UUID, since: datetime) -> Headline:
        row = self._session.execute(select(_headline(user_id, since))).mappings().one()
        return Headline(**dict(row))

    def dashboard_header(
        self, user_id: UUID, since: datetime
    ) -> tuple[User, UserPreference | None, Headline, bool] | None:
        totals = _headline(user_id, since)
        statement = (
            select(
                User,
                UserPreference,
                select(CalendarConnection.id).where(CalendarConnection.user_id == user_id).exists(),
                totals,
            )
            .select_from(User)
            .outerjoin(UserPreference, UserPreference.user_id == User.id)
            .join(totals, true())
            .where(User.id == user_id)
        )
        row = self._session.execute(statement).one_or_none()
        if row is None:
            return None
        return (
            row[0],
            row[1],
            Headline(**{column.key: row._mapping[column.key] for column in totals.c}),
            row[2],
        )

    def ownership_type_counts(self, user_id: UUID) -> list[Row[tuple[str, int]]]:
        statement = (
            select(UserCollectionItem.ownership_type, func.count(UserCollectionItem.id))
            .where(UserCollectionItem.user_id == user_id)
            .group_by(UserCollectionItem.ownership_type)
            .order_by(func.count(UserCollectionItem.id).desc(), UserCollectionItem.ownership_type)
        )
        return list(self._session.execute(statement).all())

    def unclassified_item_count(self, user_id: UUID) -> int:
        """Items whose fragrance carries no accord, season or occasion rows.

        Custom entries normally land here, which is why insights report the
        number rather than pretending the breakdowns cover everything.
        """
        classified = (
            select(FragranceAccord.fragrance_id)
            .union(
                select(FragranceSeason.fragrance_id),
                select(FragranceOccasion.fragrance_id),
            )
            .subquery()
        )
        statement = select(func.count(UserCollectionItem.id)).where(
            UserCollectionItem.user_id == user_id,
            UserCollectionItem.fragrance_id.not_in(select(classified.c.fragrance_id)),
        )
        return self._session.scalar(statement) or 0

    def accord_breakdown(self, user_id: UUID) -> list[Row[tuple[str, int]]]:
        statement = (
            select(Accord.name, func.count(UserCollectionItem.id))
            .join(FragranceAccord, FragranceAccord.accord_id == Accord.id)
            .join(
                UserCollectionItem, UserCollectionItem.fragrance_id == FragranceAccord.fragrance_id
            )
            .where(UserCollectionItem.user_id == user_id)
            .group_by(Accord.name)
            .order_by(func.count(UserCollectionItem.id).desc(), Accord.name)
            .limit(12)
        )
        return list(self._session.execute(statement).all())

    def season_breakdown(self, user_id: UUID) -> list[Row[tuple[str, int]]]:
        statement = (
            select(FragranceSeason.season, func.count(UserCollectionItem.id))
            .join(
                UserCollectionItem,
                UserCollectionItem.fragrance_id == FragranceSeason.fragrance_id,
            )
            .where(UserCollectionItem.user_id == user_id)
            .group_by(FragranceSeason.season)
            .order_by(func.count(UserCollectionItem.id).desc(), FragranceSeason.season)
        )
        return list(self._session.execute(statement).all())

    def occasion_breakdown(self, user_id: UUID) -> list[Row[tuple[str, int]]]:
        statement = (
            select(FragranceOccasion.occasion, func.count(UserCollectionItem.id))
            .join(
                UserCollectionItem,
                UserCollectionItem.fragrance_id == FragranceOccasion.fragrance_id,
            )
            .where(UserCollectionItem.user_id == user_id)
            .group_by(FragranceOccasion.occasion)
            .order_by(func.count(UserCollectionItem.id).desc(), FragranceOccasion.occasion)
        )
        return list(self._session.execute(statement).all())

    def most_worn(
        self, user_id: UUID, limit: int = 5
    ) -> list[Row[tuple[UUID, UUID, str, str, int]]]:
        statement = (
            select(
                UserCollectionItem.id,
                Fragrance.id,
                Fragrance.name,
                Brand.name,
                func.count(WearLog.id),
            )
            .select_from(WearLog)
            .join(UserCollectionItem, UserCollectionItem.id == WearLog.collection_item_id)
            .join(Fragrance, Fragrance.id == UserCollectionItem.fragrance_id)
            .join(Brand, Brand.id == Fragrance.brand_id)
            .where(WearLog.user_id == user_id)
            .group_by(UserCollectionItem.id, Fragrance.id, Fragrance.name, Brand.name)
            .order_by(func.count(WearLog.id).desc(), Fragrance.name)
            .limit(limit)
        )
        return list(self._session.execute(statement).all())
