"""Reads behind the Discover shelves: what is popular, and what sits near a member's bottles."""

from __future__ import annotations

from collections import defaultdict
from uuid import UUID

from sqlalchemy import Subquery, desc, func, select
from sqlalchemy.orm import Session

from scentiq_api.models import (
    Accord,
    Brand,
    Fragrance,
    FragranceAccord,
    FragranceNote,
    FragranceSimilarity,
    Note,
    UserCollectionItem,
    UserPreference,
)
from scentiq_api.repositories.fragrances import _summary_options

# The most voted-for fragrances. They hold about two thirds of all votes in the catalog.
POPULAR = 5_000


class ShelfRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def _popular(self) -> Subquery:
        return (
            select(
                Fragrance.id,
                Fragrance.brand_id,
                Fragrance.rating_average,
                Fragrance.rating_count,
                Fragrance.popularity_score,
            )
            .where(Fragrance.owner_user_id.is_(None))
            .order_by(desc(Fragrance.popularity_score).nullslast(), Fragrance.id)
            .limit(POPULAR)
            .subquery()
        )

    def popular_ratings(self) -> dict[UUID, tuple[UUID, float | None, int]]:
        """House, average and number of ratings for each popular fragrance, most popular first."""
        popular = self._popular()
        statement = select(
            popular.c.id, popular.c.brand_id, popular.c.rating_average, popular.c.rating_count
        ).order_by(popular.c.popularity_score.desc().nullslast(), popular.c.id)
        return {
            fragrance_id: (brand_id, float(average) if average is not None else None, count or 0)
            for fragrance_id, brand_id, average, count in self._session.execute(statement)
        }

    def popular_accords(self) -> dict[UUID, dict[str, float]]:
        popular = self._popular()
        found: dict[UUID, dict[str, float]] = defaultdict(dict)
        for fragrance_id, slug, weight in self._session.execute(
            select(FragranceAccord.fragrance_id, Accord.slug, FragranceAccord.weight)
            .join(popular, popular.c.id == FragranceAccord.fragrance_id)
            .join(Accord, Accord.id == FragranceAccord.accord_id)
        ):
            found[fragrance_id][slug] = float(weight)
        return dict(found)

    def houses(self, limit: int) -> list[tuple[UUID, str, str]]:
        """Houses by how many of the popular fragrances are theirs: id, name and slug."""
        popular = self._popular()
        return [
            (row[0], row[1], row[2])
            for row in self._session.execute(
                select(Brand.id, Brand.name, Brand.slug)
                .join(popular, popular.c.brand_id == Brand.id)
                .where(Brand.owner_user_id.is_(None))
                .group_by(Brand.id, Brand.name, Brand.slug)
                .order_by(func.count().desc(), Brand.name)
                .limit(limit)
            )
        ]

    def house_sizes(self, brand_ids: list[UUID]) -> dict[UUID, int]:
        return {
            brand_id: count
            for brand_id, count in self._session.execute(
                select(Fragrance.brand_id, func.count())
                .where(Fragrance.brand_id.in_(brand_ids), Fragrance.owner_user_id.is_(None))
                .group_by(Fragrance.brand_id)
            )
        }

    def notes(self, limit: int) -> list[tuple[str, str, int]]:
        """Notes by how many popular fragrances list them. "Woody notes" and such say little."""
        popular = self._popular()
        uses = func.count(func.distinct(FragranceNote.fragrance_id))
        return [
            (row[0], row[1], row[2])
            for row in self._session.execute(
                select(Note.name, Note.slug, uses)
                .join(FragranceNote, FragranceNote.note_id == Note.id)
                .join(popular, popular.c.id == FragranceNote.fragrance_id)
                .where(Note.slug.not_like("%notes"))
                .group_by(Note.name, Note.slug)
                .order_by(uses.desc(), Note.name)
                .limit(limit)
            )
        ]

    def owned(self, user_id: UUID) -> list[UUID]:
        """Owned fragrances, best rated first, then newest."""
        rows = self._session.execute(
            select(UserCollectionItem.fragrance_id)
            .where(UserCollectionItem.user_id == user_id, UserCollectionItem.status == "owned")
            .order_by(
                desc(UserCollectionItem.user_rating).nullslast(),
                desc(UserCollectionItem.created_at),
                UserCollectionItem.id,
            )
        )
        return list(dict.fromkeys(row[0] for row in rows))

    def set_aside(self, user_id: UUID) -> set[UUID]:
        """Fragrances the member asked not to be shown."""
        preferences = self._session.get(UserPreference, user_id)
        return (
            {UUID(str(value)) for value in (preferences.excluded_fragrance_ids or [])}
            if (preferences)
            else set()
        )

    def accord_names(self, fragrance_ids: list[UUID]) -> list[tuple[str, float]]:
        if not fragrance_ids:
            return []
        return [
            (name, float(weight))
            for name, weight in self._session.execute(
                select(Accord.name, FragranceAccord.weight)
                .join(Accord, Accord.id == FragranceAccord.accord_id)
                .where(FragranceAccord.fragrance_id.in_(fragrance_ids))
            )
        ]

    def reminders(self, fragrance_ids: list[UUID]) -> dict[UUID, list[UUID]]:
        """What people say each fragrance reminds them of, most agreed with first."""
        if not fragrance_ids:
            return {}
        net = func.coalesce(FragranceSimilarity.up_votes, 0) - func.coalesce(
            FragranceSimilarity.down_votes, 0
        )
        found: dict[UUID, list[UUID]] = defaultdict(list)
        for fragrance_id, similar_id in self._session.execute(
            select(FragranceSimilarity.fragrance_id, FragranceSimilarity.similar_fragrance_id)
            .join(Fragrance, Fragrance.id == FragranceSimilarity.similar_fragrance_id)
            .where(
                FragranceSimilarity.fragrance_id.in_(fragrance_ids),
                FragranceSimilarity.kind == "reminds_me_of",
                Fragrance.owner_user_id.is_(None),
                net > 0,
            )
            .order_by(net.desc(), FragranceSimilarity.similar_fragrance_id)
        ):
            found[fragrance_id].append(similar_id)
        return dict(found)

    def summaries(self, user_id: UUID, fragrance_ids: set[UUID]) -> list[Fragrance]:
        """Shared fragrances, and the member's own, with only what a card shows."""
        if not fragrance_ids:
            return []
        return list(
            self._session.scalars(
                select(Fragrance)
                .join(Fragrance.brand)
                .where(
                    Fragrance.id.in_(fragrance_ids),
                    Fragrance.owner_user_id.is_(None) | (Fragrance.owner_user_id == user_id),
                )
                .options(*_summary_options())
            ).unique()
        )
