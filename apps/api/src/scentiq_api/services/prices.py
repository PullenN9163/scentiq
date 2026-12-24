"""Keeping what shops ask for each fragrance up to date, within a monthly spending limit."""

from __future__ import annotations

import logging
import math
import time
from collections import defaultdict
from collections.abc import Callable, Iterable, Iterator, Sequence
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from itertools import batched
from uuid import UUID

from sqlalchemy import Select, delete, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session, joinedload, load_only

from scentiq_api.integrations.shopping import (
    MAX_SEARCHES,
    SEARCH_MICROUSD,
    ShoppingSearch,
    ShoppingSearchError,
)
from scentiq_api.logging import format_runtime_event
from scentiq_api.models import (
    Brand,
    Fragrance,
    FragranceOffer,
    FragrancePriceCheck,
    FragranceSource,
    PriceSpendMonth,
    UserCollectionItem,
)
from scentiq_api.models.prices import OFFER_LIFETIME
from scentiq_api.services.cutouts import has_no_picture
from scentiq_api.services.price_matching import (
    Listing,
    Offer,
    Wanted,
    best_offers,
    gender_of,
    key_of,
    strength_of,
    strength_words,
)

logger = logging.getLogger("scentiq_api.diagnostic")

SHELF_AGE = timedelta(days=7)
PRICE_AGE = timedelta(days=30)
POPULAR = 5_000
# Results are kept by the search service for 30 days.
_SEARCH_LIFETIME = timedelta(days=29)
_COLLECTORS = 8
# Collecting may run on this long past the wait, and gives up sooner when nothing is answered.
_COLLECT_GRACE = timedelta(minutes=5)
_UNANSWERED = 5
_POLL_SECONDS = 30


class PriceService:
    def __init__(
        self,
        session: Session,
        search: ShoppingSearch,
        *,
        monthly_budget_usd: float,
        without_picture: bool = False,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self.session = session
        self.search = search
        self._without_picture = without_picture
        self._ceiling = math.floor(monthly_budget_usd * 1_000_000)
        self._clock = clock
        self._sleep = sleep
        self._unanswered = 0

    def refresh(self, *, limit: int, wait: timedelta = timedelta()) -> dict[str, int | float]:
        """Collect finished searches, post up to `limit` new ones, and wait for what is left."""
        deadline = self._clock() + wait
        self._drop_old_offers()
        latest = deadline + _COLLECT_GRACE
        counts = self.collect(latest)
        requested, trouble = 0, None
        try:
            requested = self.request(limit)
        except ShoppingSearchError as error:
            # Searches posted before this are paid for, so their results are still collected.
            logger.warning(format_runtime_event("price_search_unavailable", "WARNING"))
            trouble = error
        while (waiting := self._waiting()) and self._clock() < deadline:
            self._sleep(_POLL_SECONDS)
            for key, value in self.collect(latest).items():
                counts[key] += value
        if trouble is not None:
            # The run did not do what it was asked to, so it must not look like a success.
            raise trouble
        return {
            **counts,
            "requested": requested,
            "waiting": waiting,
            "spent_this_month_usd": round(self._spent() / 1_000_000, 4),
        }

    # Choosing

    def due(self, limit: int) -> list[UUID]:
        """Whose prices to look for next: shelves, opened pages, popular ones, then the rest."""
        now = self._clock()
        check = FragrancePriceCheck
        on_a_shelf = Fragrance.id.in_(
            select(UserCollectionItem.fragrance_id).where(
                UserCollectionItem.status.in_(("owned", "wishlist"))
            )
        )
        popular = Fragrance.id.in_(
            select(Fragrance.id)
            .where(Fragrance.owner_user_id.is_(None), Fragrance.popularity_score.is_not(None))
            .order_by(Fragrance.popularity_score.desc())
            .limit(POPULAR)
            .scalar_subquery()
        )

        def older(age: timedelta) -> object:
            return or_(check.tried_at.is_(None), check.tried_at < now - age)

        # A member's own entry is private, so its name never leaves ScentIQ.
        shared: Select[tuple[UUID]] = (
            select(Fragrance.id)
            .outerjoin(check, check.fragrance_id == Fragrance.id)
            .where(Fragrance.owner_user_id.is_(None), check.task_id.is_(None))
        )
        if self._without_picture:
            shared = shared.where(has_no_picture())
        by_popularity = (Fragrance.popularity_score.desc().nullslast(), Fragrance.id)
        chosen: dict[UUID, None] = {}
        for statement in (
            shared.where(on_a_shelf, older(SHELF_AGE)).order_by(*by_popularity),  # type: ignore[arg-type]
            shared.where(check.wanted_at.is_not(None), older(PRICE_AGE)).order_by(  # type: ignore[arg-type]
                check.wanted_at, Fragrance.id
            ),
            shared.where(popular, older(PRICE_AGE)).order_by(*by_popularity),  # type: ignore[arg-type]
            shared.where(check.tried_at.is_(None)).order_by(*by_popularity),
            shared.where(check.tried_at < now - PRICE_AGE).order_by(check.tried_at, Fragrance.id),
        ):
            if len(chosen) >= limit:
                break
            chosen.update(dict.fromkeys(self.session.scalars(statement.limit(limit))))
        return list(chosen)[:limit]

    # Searching

    def request(self, limit: int) -> int:
        """Post searches for whatever is due. Stops at `limit` or at the spending limit."""
        posted = 0
        for ids in batched(self.due(limit) if limit > 0 else [], MAX_SEARCHES, strict=False):
            wanted = self._wanted(ids)
            for fragrance_id, item in list(wanted.items()):
                if not item.recognizable:
                    # Nothing found could count, so it is not worth paying for.
                    self._check(fragrance_id).tried_at = self._clock()
                    del wanted[fragrance_id]
            if not wanted:
                self.session.commit()
                continue
            affordable = max(0, self._ceiling - self._spent()) // SEARCH_MICROUSD
            order = [fragrance_id for fragrance_id in ids if fragrance_id in wanted][:affordable]
            reserved = len(order) * SEARCH_MICROUSD
            month = self._reserve(reserved) if order else None
            if month is None:
                logger.warning(format_runtime_event("price_budget_reached", "WARNING"))
                break
            # The rows must exist before anything is paid for: a member opening one of these pages
            # adds its row too, and losing that race would lose the searches.
            self._add_checks(order)
            # If this fails the money may be spent, so the reservation stands.
            try:
                result = self.search.post([wanted[fragrance_id].query for fragrance_id in order])
            except ShoppingSearchError as error:
                if str(error).startswith("search_refused_4"):
                    # An answer that nothing was taken, such as an account without credit.
                    self._charge(month, -reserved)
                    self.session.commit()
                raise
            now, turned_away = self._clock(), 0
            for place, (fragrance_id, task_id) in enumerate(
                zip(order, result.task_ids, strict=True)
            ):
                check = self._check(fragrance_id)
                if task_id is not None:
                    check.task_id, check.requested_at, check.wanted_at = task_id, now, None
                    posted += 1
                elif place in result.refused:
                    # It would be refused again, so leave it until its next turn.
                    check.tried_at, check.wanted_at = now, None
                else:
                    turned_away += 1
            # Without a stated cost the reservation stands, so the limit still holds.
            if result.cost_microusd is not None:
                self._charge(month, result.cost_microusd - reserved)
            self.session.commit()
            if turned_away:
                # The account or the service is the trouble, so the rest would go the same way.
                logger.warning(format_runtime_event("price_search_turned_away", "WARNING"))
                break
        return posted

    def collect(self, latest: datetime | None = None) -> dict[str, int]:
        """Save the results of every search that has finished, starting no batch after `latest`."""
        counts = {"checked": 0, "priced": 0, "failed": 0}
        self._unanswered = 0
        pending = [
            (row[0], row[1], row[2])
            for row in self.session.execute(
                select(
                    FragrancePriceCheck.fragrance_id,
                    FragrancePriceCheck.task_id,
                    FragrancePriceCheck.requested_at,
                )
                .where(FragrancePriceCheck.task_id.is_not(None))
                .order_by(FragrancePriceCheck.requested_at)
            )
        ]
        self.session.commit()
        for batch in batched(pending, MAX_SEARCHES, strict=False):
            if self._unanswered >= _UNANSWERED or (latest is not None and self._clock() > latest):
                break
            with ThreadPoolExecutor(_COLLECTORS) as pool:
                results = list(pool.map(self._result, (str(task_id) for _, task_id, _ in batch)))
            wanted = self._wanted([fragrance_id for fragrance_id, _, _ in batch])
            for (fragrance_id, _, requested_at), result in zip(batch, results, strict=True):
                if isinstance(result, ShoppingSearchError) or result is None:
                    asked = requested_at.replace(tzinfo=UTC) if requested_at else self._clock()
                    gone = str(result).startswith("search_failed")
                    if gone or self._clock() - asked > _SEARCH_LIFETIME:
                        check = self._check(fragrance_id)
                        check.task_id, check.tried_at = None, self._clock()
                        counts["failed"] += 1
                    continue
                offers = best_offers(wanted[fragrance_id], result) if fragrance_id in wanted else []
                self._save(fragrance_id, offers)
                counts["checked"] += 1
                counts["priced"] += bool(offers)
            self.session.commit()
        return counts

    def _result(self, task_id: str) -> list[Listing] | ShoppingSearchError | None:
        if self._unanswered >= _UNANSWERED:
            return None
        try:
            result = self.search.collect(task_id)
        except ShoppingSearchError as error:
            # Several in a row without any answer mean the service is in trouble, and waiting for
            # each of them to time out could take all night. An error about one search is an answer.
            silent = str(error) == "search_unavailable"
            self._unanswered = self._unanswered + 1 if silent else 0
            return error
        self._unanswered = 0
        return result

    def _wanted(self, ids: Sequence[UUID]) -> dict[UUID, Wanted]:
        """What to look for, and what else each house sells that could be taken for it."""
        items = self.session.scalars(
            select(Fragrance)
            .where(Fragrance.id.in_(ids))
            .options(
                load_only(
                    Fragrance.brand_id,
                    Fragrance.name,
                    Fragrance.concentration,
                    Fragrance.gender,
                    Fragrance.release_year,
                    Fragrance.product_line,
                ),
                joinedload(Fragrance.brand).load_only(Brand.name),
            )
        ).all()
        names = {item.brand_id: item.brand.name for item in items}
        siblings: defaultdict[
            tuple[UUID, str], set[tuple[UUID, str | None, str | None, frozenset[str]]]
        ]
        siblings = defaultdict(set)
        house_names: defaultdict[UUID, set[str]] = defaultdict(set)
        for row in self.session.execute(
            select(
                Fragrance.id,
                Fragrance.brand_id,
                Fragrance.name,
                Fragrance.concentration,
                Fragrance.gender,
            ).where(Fragrance.brand_id.in_(names), Fragrance.owner_user_id.is_(None))
        ):
            strength = strength_of(row.concentration) or strength_of(row.name)
            key = key_of(row.name, names[row.brand_id])
            siblings[row.brand_id, key].add(
                (row.id, strength, gender_of(row.gender, row.name), strength_words(row.name))
            )
            if key:
                house_names[row.brand_id].add(key)
        keys = {item.id: key_of(item.name, item.brand.name) for item in items}
        others = {
            item.id: [
                entry for entry in siblings[item.brand_id, keys[item.id]] if entry[0] != item.id
            ]
            for item in items
        }
        return {
            item.id: Wanted(
                house=item.brand.name,
                name=item.name,
                concentration=item.concentration,
                gender=item.gender,
                release_year=item.release_year,
                line=item.product_line,
                other_strengths=frozenset(strength for _, strength, _, _ in others[item.id]),
                other_genders=frozenset(
                    gender for _, _, gender, _ in others[item.id] if gender is not None
                ),
                other_words=frozenset[str]().union(*(words for *_, words in others[item.id])),
                other_names=frozenset(house_names[item.brand_id] - {keys[item.id]}),
            )
            for item in items
        }

    # Saving

    def _add_checks(self, ids: Sequence[UUID]) -> None:
        insert = sqlite_insert if self.session.get_bind().dialect.name == "sqlite" else pg_insert
        self.session.execute(
            insert(FragrancePriceCheck)
            .values([{"fragrance_id": fragrance_id} for fragrance_id in ids])
            .on_conflict_do_nothing()
        )
        self.session.commit()

    def _check(self, fragrance_id: UUID) -> FragrancePriceCheck:
        check = self.session.get(FragrancePriceCheck, fragrance_id)
        if check is None:
            check = FragrancePriceCheck(fragrance_id=fragrance_id)
            self.session.add(check)
        return check

    def _save(self, fragrance_id: UUID, offers: Sequence[Offer]) -> None:
        now = self._clock()
        self.session.execute(
            delete(FragranceOffer).where(FragranceOffer.fragrance_id == fragrance_id)
        )
        self.session.add_all(
            FragranceOffer(
                fragrance_id=fragrance_id,
                shop=offer.shop,
                size_ml=offer.size_ml,
                price=offer.price,
                url=offer.url,
                image_url=offer.image_url,
                seen_at=now,
            )
            for offer in offers
        )
        self._summarize([fragrance_id], offers[0] if offers else None)
        check = self._check(fragrance_id)
        check.task_id, check.checked_at, check.tried_at = None, now, now

    def _summarize(self, ids: Iterable[UUID], cheapest: Offer | None) -> None:
        # `updated_at` drives recommendation caches; a new price must not disturb them.
        self.session.execute(
            update(Fragrance)
            .where(Fragrance.id.in_(list(ids)))
            .values(
                price_from=cheapest.price if cheapest else None,
                price_from_shop=cheapest.shop if cheapest else None,
                price_from_ml=cheapest.size_ml if cheapest else None,
                price_seen_at=self._clock() if cheapest else None,
                updated_at=Fragrance.updated_at,
            )
            .execution_options(synchronize_session=False)
        )

    def _drop_old_offers(self) -> None:
        old = FragranceOffer.seen_at < self._clock() - OFFER_LIFETIME
        # Every offer of a fragrance is replaced at once, so they all grow old together.
        ids = list(self.session.scalars(select(FragranceOffer.fragrance_id).where(old).distinct()))
        for batch in batched(ids, 1_000, strict=False):
            self.session.execute(
                delete(FragranceOffer).where(FragranceOffer.fragrance_id.in_(batch))
            )
            self._summarize(batch, None)
        self.session.commit()

    def _waiting(self) -> int:
        waiting = select(func.count()).where(FragrancePriceCheck.task_id.is_not(None))
        count = self.session.scalar(waiting) or 0
        self.session.commit()
        return count

    # Spending

    def _reserve(self, amount: int) -> str | None:
        """Set `amount` aside before it is spent. None when that would pass the limit."""
        month = self._clock().strftime("%Y-%m")
        insert = sqlite_insert if self.session.get_bind().dialect.name == "sqlite" else pg_insert
        self.session.execute(
            insert(PriceSpendMonth).values(month=month, charged_microusd=0).on_conflict_do_nothing()
        )
        reserved = self.session.execute(
            update(PriceSpendMonth)
            .where(
                PriceSpendMonth.month == month,
                PriceSpendMonth.charged_microusd <= self._ceiling - amount,
            )
            .values(charged_microusd=PriceSpendMonth.charged_microusd + amount)
            .returning(PriceSpendMonth.month)
        ).scalar_one_or_none()
        self.session.commit()
        return reserved

    def _charge(self, month: str, difference: int) -> None:
        """Correct a reservation to what the searches really cost."""
        self.session.execute(
            update(PriceSpendMonth)
            .where(PriceSpendMonth.month == month)
            .values(charged_microusd=PriceSpendMonth.charged_microusd + difference)
        )

    def _spent(self) -> int:
        month = self._clock().strftime("%Y-%m")
        return (
            self.session.scalar(
                select(PriceSpendMonth.charged_microusd).where(PriceSpendMonth.month == month)
            )
            or 0
        )


def shop_photos(session: Session) -> Iterator[dict[str, str]]:
    """Photos of fragrances that have no bottle picture, for scripts/cutouts/cut.py.

    One line for each photo, with a fragrance's photos together, since the first may not cut well.
    """
    rows = session.execute(
        select(
            Fragrance.id,
            Fragrance.name,
            Brand.name.label("house"),
            FragranceOffer.image_url,
            func.min(FragranceOffer.url).label("page_url"),
        )
        .join(Brand, Brand.id == Fragrance.brand_id)
        .join(FragranceOffer, FragranceOffer.fragrance_id == Fragrance.id)
        .where(
            has_no_picture(),
            Fragrance.owner_user_id.is_(None),
            FragranceOffer.image_url.is_not(None),
        )
        .group_by(Fragrance.id, Fragrance.name, Brand.name, FragranceOffer.image_url)
        .order_by(Fragrance.id, func.max(FragranceOffer.size_ml).desc(), FragranceOffer.image_url)
    ).all()
    records: dict[UUID, tuple[str, str]] = {}
    for ids in batched(dict.fromkeys(row.id for row in rows), 1_000, strict=False):
        for link in session.execute(
            select(
                FragranceSource.fragrance_id,
                FragranceSource.source,
                FragranceSource.source_record_id,
            )
            .where(FragranceSource.fragrance_id.in_(ids))
            .order_by(FragranceSource.source, FragranceSource.source_record_id)
        ):
            records.setdefault(link.fragrance_id, (link.source, link.source_record_id))
    for row in rows:
        if row.id in records:
            source, record = records[row.id]
            yield {
                "source": source,
                "record": record,
                "name": row.name,
                "house": row.house,
                "image_url": row.image_url,
                "page_url": row.page_url or "",
            }


def prices_are_old(seen: datetime | None, now: datetime | None = None) -> bool:
    if seen is None:
        return True
    return seen.replace(tzinfo=seen.tzinfo or UTC) < (now or datetime.now(UTC)) - PRICE_AGE


def want_prices(session: Session, fragrance_id: UUID, *, now: datetime | None = None) -> bool:
    """Ask for newer prices for a shared fragrance a member opened, when the known ones are old."""
    now = now or datetime.now(UTC)
    check = session.get(FragrancePriceCheck, fragrance_id)
    if check is not None and (
        check.wanted_at or check.task_id or not prices_are_old(check.tried_at, now)
    ):
        # Most views change nothing, so they should write nothing.
        return False
    insert = sqlite_insert if session.get_bind().dialect.name == "sqlite" else pg_insert
    statement = insert(FragrancePriceCheck).values(fragrance_id=fragrance_id, wanted_at=now)
    changed = session.execute(
        statement.on_conflict_do_update(
            index_elements=[FragrancePriceCheck.fragrance_id],
            set_={"wanted_at": now},
            where=FragrancePriceCheck.wanted_at.is_(None)
            & FragrancePriceCheck.task_id.is_(None)
            & or_(
                FragrancePriceCheck.tried_at.is_(None),
                FragrancePriceCheck.tried_at < now - PRICE_AGE,
            ),
        ).returning(FragrancePriceCheck.fragrance_id)
    )
    return changed.first() is not None
