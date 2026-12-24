"""Catalog access.

Every query is scoped to a caller: shared curated rows (NULL owner) are visible
to everyone, custom rows only to the user who created them. There is no method
here that can read another user's private entry.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import ColumnElement, Select, and_, desc, func, or_, select
from sqlalchemy.orm import Session, contains_eager, joinedload, load_only, selectinload
from sqlalchemy.sql.base import ExecutableOption

from scentiq_api.catalog_import.normalize import fold
from scentiq_api.models import (
    Accord,
    Brand,
    Fragrance,
    FragranceAccord,
    FragranceCommunityStats,
    FragranceNote,
    FragranceOffer,
    FragrancePerfumer,
    FragrancePriceCheck,
    FragranceSimilarity,
    Note,
)
from scentiq_api.models.prices import is_current

MAX_SEARCH_LIMIT = 50
# A rating counts as typical until about this many people have voted.
TYPICAL_RATING = 3.9
_RATING_WEIGHT = 200
_CONCENTRATIONS = {"edp": "eau de parfum", "edt": "eau de toilette", "edc": "eau de cologne"}


def _catalog_options() -> tuple[ExecutableOption, ...]:
    return (
        joinedload(Fragrance.brand),
        selectinload(Fragrance.note_links).joinedload(FragranceNote.note),
        selectinload(Fragrance.accord_links).joinedload(FragranceAccord.accord),
        selectinload(Fragrance.seasons),
        selectinload(Fragrance.occasions),
        selectinload(Fragrance.perfumer_links).joinedload(FragrancePerfumer.perfumer),
        selectinload(Fragrance.community),
        selectinload(Fragrance.source_links),
    )


def _summary_options(*, bounded: bool = False) -> tuple[ExecutableOption, ...]:
    """Load exactly the fields read by ``to_fragrance_summary``."""
    # On short pages SQLAlchemy limits the parent query before joining accords.
    load_accords = joinedload if bounded else selectinload
    return (
        load_only(
            Fragrance.id,
            Fragrance.brand_id,
            Fragrance.owner_user_id,
            Fragrance.updated_at,
            Fragrance.name,
            Fragrance.concentration,
            Fragrance.release_year,
            Fragrance.image_blob_path,
            Fragrance.image_url,
            Fragrance.cutout_code,
            Fragrance.cutout_foot,
            Fragrance.price_from,
            Fragrance.price_from_shop,
            Fragrance.price_from_ml,
            Fragrance.price_seen_at,
            Fragrance.gender,
            Fragrance.olfactory_family,
            Fragrance.rating_average,
            Fragrance.rating_count,
            Fragrance.longevity_score,
            Fragrance.projection_level,
        ),
        # Reuse the brand join required for sorting rather than joining it twice.
        contains_eager(Fragrance.brand),
        load_accords(Fragrance.accord_links).joinedload(FragranceAccord.accord),
    )


def _visible_to(user_id: UUID) -> ColumnElement[bool]:
    return or_(Fragrance.owner_user_id.is_(None), Fragrance.owner_user_id == user_id)


class FragranceRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def _base_query(
        self,
        user_id: UUID,
        *,
        options: tuple[ExecutableOption, ...] | None = None,
    ) -> Select[tuple[Fragrance]]:
        return (
            select(Fragrance)
            .join(Fragrance.brand)
            .where(_visible_to(user_id))
            .options(*(options if options is not None else _catalog_options()))
        )

    def has_custom_entries(self, user_id: UUID) -> bool:
        owned = select(Fragrance.id).where(Fragrance.owner_user_id == user_id)
        return bool(self._session.scalar(select(owned.exists())))

    def search(
        self,
        user_id: UUID,
        *,
        query: str | None = None,
        limit: int | None = 25,
        offset: int = 0,
        gender: str | None = None,
        family: str | None = None,
        season: str | None = None,
        accord: str | None = None,
        house: str | None = None,
        note: str | None = None,
        sort: str = "relevance",
        exclude_ids: set[UUID] | None = None,
        shared_only: bool = False,
        minimum_value: float | None = None,
        _max_limit: int = MAX_SEARCH_LIMIT,
        _options: tuple[ExecutableOption, ...] | None = None,
    ) -> list[Fragrance]:
        statement = self._base_query(
            user_id,
            options=_options
            or _summary_options(bounded=limit is not None and limit <= MAX_SEARCH_LIMIT),
        )
        if shared_only:
            statement = statement.where(Fragrance.owner_user_id.is_(None))
        if exclude_ids:
            statement = statement.where(Fragrance.id.not_in(exclude_ids))
        folded_query = fold(query or "")
        if query and query.strip() and not folded_query:
            return []
        document = Fragrance.search_text
        literal_matches = []
        postgres = self._session.get_bind().dialect.name == "postgresql"
        for term in dict.fromkeys(folded_query.split()):
            literal: ColumnElement[bool] = document.like(f"%{term}%")
            if term in _CONCENTRATIONS:
                literal = or_(literal, document.like(f"%{_CONCENTRATIONS[term]}%"))
            literal_matches.append(literal)
            # pg_trgm word similarity compares against part of the indexed document.
            # Keep short fragments literal to avoid noisy near matches.
            if postgres and len(term) >= 5:
                statement = statement.where(or_(literal, document.bool_op("%>")(term)))
            else:
                statement = statement.where(literal)
        if gender:
            statement = statement.where(Fragrance.gender == gender)
        if family:
            statement = statement.where(func.lower(Fragrance.olfactory_family) == family.lower())
        if season:
            statement = statement.where(Fragrance.seasons.any(season=season))
        if accord:
            statement = statement.where(
                Fragrance.accord_links.any(
                    FragranceAccord.accord.has(func.lower(Accord.name) == accord.lower())
                )
            )
        if house:
            statement = statement.where(Brand.slug == house, Brand.owner_user_id.is_(None))
        if note:
            # Finding the note first lets the popularity index stop after a page.
            note_id = select(Note.id).where(Note.slug == note).scalar_subquery()
            statement = statement.where(Fragrance.note_links.any(FragranceNote.note_id == note_id))
        if minimum_value is not None:
            statement = statement.where(
                Fragrance.community.has(
                    FragranceCommunityStats.price_value_average >= minimum_value
                )
            )

        if sort == "relevance" and folded_query:
            statement = statement.order_by(
                and_(*literal_matches).desc(),
                (func.lower(Fragrance.name) == folded_query).desc(),
                func.lower(Fragrance.name).like(f"{folded_query}%").desc(),
                document.like(f"%{folded_query}%").desc(),
                document.like(f"{folded_query}%").desc(),
                desc(Fragrance.popularity_score).nullslast(),
                Brand.name,
                Fragrance.name,
            )
        elif sort == "rating":
            statement = statement.order_by(
                # A few perfect votes should not outrank thousands of good ones.
                desc(
                    (
                        func.coalesce(Fragrance.rating_average, 0)
                        * func.coalesce(Fragrance.rating_count, 0)
                        + TYPICAL_RATING * _RATING_WEIGHT
                    )
                    / (func.coalesce(Fragrance.rating_count, 0) + _RATING_WEIGHT)
                ),
                desc(Fragrance.rating_count).nullslast(),
                Brand.name,
                Fragrance.name,
            )
        elif sort == "name":
            statement = statement.order_by(Brand.name, Fragrance.name)
        else:
            statement = statement.order_by(
                desc(Fragrance.popularity_score).nullslast(), Brand.name, Fragrance.name
            )
        statement = statement.order_by(Fragrance.id)
        if limit is not None:
            statement = statement.offset(max(offset, 0)).limit(min(max(limit, 1), _max_limit))
        return list(self._session.scalars(statement).unique())

    def get(self, user_id: UUID, fragrance_id: UUID) -> Fragrance | None:
        statement = (
            select(Fragrance)
            .where(Fragrance.id == fragrance_id, _visible_to(user_id))
            .options(*_catalog_options())
        )
        return self._session.scalar(statement)

    def get_many(self, user_id: UUID, fragrance_ids: set[UUID]) -> list[Fragrance]:
        if not fragrance_ids:
            return []
        statement = (
            select(Fragrance)
            .where(Fragrance.id.in_(fragrance_ids), _visible_to(user_id))
            .options(*_catalog_options())
            .order_by(Fragrance.name, Fragrance.id)
        )
        return list(self._session.scalars(statement).unique())

    def similar(self, user_id: UUID, fragrance_id: UUID, *, limit: int = 8) -> list[Fragrance]:
        net_votes = func.coalesce(FragranceSimilarity.up_votes, 0) - func.coalesce(
            FragranceSimilarity.down_votes, 0
        )
        statement = (
            select(Fragrance)
            .join(
                FragranceSimilarity,
                FragranceSimilarity.similar_fragrance_id == Fragrance.id,
            )
            .where(
                FragranceSimilarity.fragrance_id == fragrance_id,
                FragranceSimilarity.kind == "reminds_me_of",
                _visible_to(user_id),
            )
            .options(*_catalog_options())
            .order_by(desc(net_votes), FragranceSimilarity.rank, Fragrance.id)
            .limit(min(max(limit, 1), 8))
        )
        return list(self._session.scalars(statement))

    def offers(self, fragrance_id: UUID) -> tuple[list[FragranceOffer], datetime | None]:
        """What shops ask, cheapest first, and when they were last searched."""
        checked_at = self._session.scalar(
            select(FragrancePriceCheck.checked_at).where(
                FragrancePriceCheck.fragrance_id == fragrance_id
            )
        )
        if checked_at is None:
            return [], None
        statement = (
            select(FragranceOffer)
            .where(FragranceOffer.fragrance_id == fragrance_id)
            .order_by(FragranceOffer.price, FragranceOffer.shop, FragranceOffer.size_ml)
        )
        return [offer for offer in self._session.scalars(statement) if is_current(offer.seen_at)], (
            checked_at
        )

    def find_custom_duplicate(
        self,
        user_id: UUID,
        *,
        brand_name: str,
        name: str,
        concentration: str,
    ) -> Fragrance | None:
        """Existing private entry matching a would-be new one, case-insensitively."""
        statement = (
            select(Fragrance)
            .join(Fragrance.brand)
            .where(
                Fragrance.owner_user_id == user_id,
                func.lower(Brand.name) == brand_name.lower(),
                func.lower(Fragrance.name) == name.lower(),
                func.lower(Fragrance.concentration) == concentration.lower(),
            )
            .options(joinedload(Fragrance.brand))
        )
        return self._session.scalar(statement)

    def find_or_create_custom_brand(self, user_id: UUID, brand_name: str) -> Brand:
        """Reuse a shared brand when the name matches, else the user's own brand.

        Matching a curated brand keeps a user's custom fragrance attached to the
        real house instead of creating a private duplicate of it.
        """
        shared = self._session.scalar(
            select(Brand).where(
                Brand.owner_user_id.is_(None),
                func.lower(Brand.name) == brand_name.lower(),
            )
        )
        if shared is not None:
            return shared

        owned = self._session.scalar(
            select(Brand).where(
                Brand.owner_user_id == user_id,
                func.lower(Brand.name) == brand_name.lower(),
            )
        )
        if owned is not None:
            return owned

        brand = Brand(
            name=brand_name,
            slug=_slugify(brand_name),
            owner_user_id=user_id,
        )
        self._session.add(brand)
        self._session.flush()
        return brand

    def add_custom(self, fragrance: Fragrance) -> Fragrance:
        self._session.add(fragrance)
        self._session.flush()
        return fragrance


def _slugify(value: str) -> str:
    cleaned = [character.lower() if character.isalnum() else "-" for character in value.strip()]
    slug = "".join(cleaned)
    while "--" in slug:
        slug = slug.replace("--", "-")
    return slug.strip("-")[:120] or "brand"
