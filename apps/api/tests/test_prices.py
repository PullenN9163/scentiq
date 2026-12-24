import json
from collections.abc import Callable, Sequence
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import httpx
import pytest
from domain_fixtures import make_brand, make_collection_item, make_fragrance, make_user
from sqlalchemy import select
from sqlalchemy.orm import Session

from scentiq_api.integrations.shopping import (
    SEARCH_MICROUSD,
    DataForSeoSearch,
    PostedSearches,
    ShoppingSearchError,
)
from scentiq_api.models import (
    CatalogImportRun,
    Fragrance,
    FragranceOffer,
    FragrancePriceCheck,
    FragranceSource,
    PriceSpendMonth,
)
from scentiq_api.repositories import FragranceRepository
from scentiq_api.repositories.discovery import DiscoveryRepository
from scentiq_api.services import FragranceService
from scentiq_api.services.fragrances import bring_up_to_date, to_fragrance_summary
from scentiq_api.services.price_matching import Listing
from scentiq_api.services.prices import PriceService, shop_photos, want_prices

NOW = datetime(2026, 12, 23, 6, tzinfo=UTC)


class FakeSearch:
    """Answers every search with the listings for its query, once `ready`."""

    def __init__(self, listings: dict[str, list[Listing]] | None = None) -> None:
        self.listings = listings or {}
        self.posted: list[str] = []
        self.ready = True
        self.error: str | None = None
        # What becomes of a query that is not taken: True when it would be refused again.
        self.not_taken: dict[str, bool] = {}
        self.on_post: Callable[[], None] = lambda: None
        self.says_cost = True
        self.asked = 0

    def post(self, queries: Sequence[str]) -> PostedSearches:
        self.on_post()
        first = len(self.posted)
        self.posted.extend(queries)
        taken = [query not in self.not_taken for query in queries]
        return PostedSearches(
            [str(first + index) if yes else None for index, yes in enumerate(taken)],
            sum(taken) * SEARCH_MICROUSD if self.says_cost else None,
            frozenset(
                index for index, query in enumerate(queries) if self.not_taken.get(query) is True
            ),
        )

    def collect(self, task_id: str) -> list[Listing] | None:
        self.asked += 1
        if self.error:
            raise ShoppingSearchError(self.error)
        return self.listings.get(self.posted[int(task_id)], []) if self.ready else None


def service(
    session: Session, search: FakeSearch, *, budget: float = 1, now: datetime = NOW
) -> PriceService:
    return PriceService(
        session, search, monthly_budget_usd=budget, clock=lambda: now, sleep=lambda _: None
    )


def offer(title: str, price: str, shop: str, image_url: str | None = None) -> Listing:
    return Listing(
        title, shop, Decimal(price), "USD", "https://shop.example/x", image_url=image_url
    )


def scent(session: Session, name: str, **more: object) -> Fragrance:
    brand = more.pop("brand", None) or make_brand(session, name=f"House {name}")
    item = make_fragrance(session, brand=brand, name=name)  # type: ignore[arg-type]
    item.concentration = "Eau de Parfum"
    for key, value in more.items():
        setattr(item, key, value)
    session.flush()
    return item


def test_prices_reach_the_card_and_the_fragrance_page(session: Session) -> None:
    item = scent(session, "Amber")
    user = make_user(session, email="prices@example.test")
    before = item.updated_at
    title = "House Amber Amber Eau de Parfum {}ml"
    search = FakeSearch(
        {
            "House Amber Eau de Parfum": [],
            "House Amber Amber Eau de Parfum": [
                offer(title.format(100), "98.00", "FragranceNet"),
                offer(title.format(50), "70.00", "Sephora"),
            ],
        }
    )
    search.listings["House Amber Eau de Parfum"] = search.listings[
        "House Amber Amber Eau de Parfum"
    ]
    prices = service(session, search)
    assert prices.request(10) == 1
    assert prices.collect() == {"checked": 1, "priced": 1, "failed": 0}

    session.expire_all()
    detail = FragranceService(FragranceRepository(session)).get(user.id, item.id)
    assert (detail.price_from, detail.price_from_shop) == ("70.00", "Sephora")
    assert detail.price_from_ml == 50
    assert [(entry.shop, entry.size_ml, entry.price_per_ml) for entry in detail.offers] == [
        ("Sephora", 50, "1.40"),
        ("FragranceNet", 100, "0.98"),
    ]
    assert detail.prices_checked_at is not None
    assert item.updated_at == before

    # The next search replaces what was known, and finding nothing clears it.
    search.listings.clear()
    later = service(session, search, now=NOW + timedelta(days=40))
    assert later.request(10) == 1
    later.collect()
    session.expire_all()
    assert item.price_from is None and item.price_from_shop is None
    assert session.scalars(select(FragranceOffer)).all() == []


def test_shelves_come_first_then_opened_pages_then_popular_ones(session: Session) -> None:
    quiet = scent(session, "Quiet", popularity_score=1)
    popular = scent(session, "Popular", popularity_score=900)
    opened = scent(session, "Opened")
    owned = scent(session, "Owned")
    private = make_fragrance(
        session,
        brand=make_brand(session, name="Mine"),
        name="Secret",
        owner_user_id=make_user(session, email="secret@example.test").id,
    )
    user = make_user(session, email="prices@example.test")
    make_collection_item(session, user=user, fragrance=owned)
    make_collection_item(session, user=user, fragrance=private)
    assert want_prices(session, opened.id, now=NOW)
    # Asking again changes nothing.
    assert not want_prices(session, opened.id, now=NOW)

    prices = service(session, FakeSearch())
    assert prices.due(10) == [owned.id, opened.id, popular.id, quiet.id]
    assert prices.due(2) == [owned.id, opened.id]

    prices.request(10)
    # Nothing is searched for twice at once, and nothing is due again straight after.
    assert prices.due(10) == []
    prices.collect()
    assert prices.due(10) == []
    assert not want_prices(session, opened.id, now=NOW)
    week = service(session, FakeSearch(), now=NOW + timedelta(days=8))
    assert week.due(10) == [owned.id]


def test_spending_stops_at_the_monthly_limit(session: Session) -> None:
    for index in range(150):
        scent(session, f"Scent{index}")
    search = FakeSearch()
    # Enough for one batch of 100 and part of the second.
    prices = service(session, search, budget=0.12)
    assert prices.request(150) == 120
    assert len(search.posted) == 120
    assert session.scalars(select(PriceSpendMonth.charged_microusd)).one() == 120_000
    assert service(session, search, budget=0.12).request(50) == 0
    # A new month starts from nothing.
    january = service(session, search, budget=0.12, now=datetime(2027, 1, 1, tzinfo=UTC))
    assert january.request(30) == 30


def test_an_unstated_cost_still_counts_toward_the_limit(session: Session) -> None:
    scent(session, "Amber")
    search = FakeSearch()
    search.says_cost = False
    assert service(session, search).request(10) == 1
    assert session.scalars(select(PriceSpendMonth.charged_microusd)).one() == SEARCH_MICROUSD


@pytest.mark.parametrize(
    ("error", "charged"),
    [("search_refused_40200", 0), ("search_unavailable", SEARCH_MICROUSD)],
)
def test_only_a_clear_refusal_gives_the_money_back(
    session: Session, error: str, charged: int
) -> None:
    scent(session, "Amber")
    search = FakeSearch()

    def fail() -> None:
        raise ShoppingSearchError(error)

    search.on_post = fail
    with pytest.raises(ShoppingSearchError):
        service(session, search).request(10)
    session.expire_all()
    assert session.scalars(select(PriceSpendMonth.charged_microusd)).one() == charged


def test_paid_searches_are_collected_when_a_later_batch_fails(session: Session) -> None:
    for index in range(150):
        scent(session, f"Scent{index}")
    search = FakeSearch()

    def fail_second() -> None:
        if search.posted:
            raise ShoppingSearchError("search_unavailable")

    search.on_post = fail_second
    with pytest.raises(ShoppingSearchError):
        service(session, search).refresh(limit=150, wait=timedelta(minutes=1))
    checks = session.scalars(select(FragrancePriceCheck)).all()
    assert sum(check.checked_at is not None for check in checks) == 100
    assert not any(check.task_id for check in checks)


def test_a_service_that_does_not_answer_is_left_alone(session: Session) -> None:
    for index in range(150):
        scent(session, f"Scent{index}")
    search = FakeSearch()
    prices = service(session, search)
    assert prices.request(150) == 150
    search.error = "search_unavailable"
    assert prices.collect() == {"checked": 0, "priced": 0, "failed": 0}
    # A few more may already have been on their way.
    assert search.asked < 20
    # An error about single searches does not keep the others waiting.
    search.error, search.asked = "search_unavailable_50000", 0
    assert prices.collect()["failed"] == 0
    assert search.asked == 150
    search.error = None
    # Nothing was lost, and a batch that would start too late waits for the next run.
    assert prices.collect(NOW - timedelta(minutes=1))["checked"] == 0
    assert prices.collect()["checked"] == 150


def test_a_name_no_title_could_match_is_not_searched_for(session: Session) -> None:
    scent(session, "عود")
    known = scent(session, "Amber")
    search = FakeSearch()
    prices = service(session, search)
    assert prices.request(10) == 1
    assert search.posted == [f"House Amber {known.name} Eau de Parfum"]
    assert prices.due(10) == []


def test_nothing_is_spent_until_a_budget_is_set(session: Session) -> None:
    scent(session, "Amber")
    search = FakeSearch()
    assert service(session, search, budget=0).request(10) == 0
    assert search.posted == []


def test_only_a_bad_query_counts_as_checked_when_a_search_is_not_taken(session: Session) -> None:
    bad = scent(session, "Bad", popularity_score=2)
    unlucky = scent(session, "Unlucky", popularity_score=1)
    search = FakeSearch()
    search.not_taken = {
        "House Bad Bad Eau de Parfum": True,
        "House Unlucky Unlucky Eau de Parfum": False,
    }
    prices = service(session, search)
    assert prices.request(10) == 0
    checks = {
        row.fragrance_id: row.tried_at for row in session.scalars(select(FragrancePriceCheck))
    }
    assert checks[bad.id] is not None and checks[unlucky.id] is None
    # Nothing was charged, and it is still due.
    assert session.scalars(select(PriceSpendMonth.charged_microusd)).one() == 0
    assert prices.due(10) == [unlucky.id]


def test_opening_a_page_while_its_search_is_posted_loses_nothing(session: Session) -> None:
    item = scent(session, "Amber")
    search = FakeSearch()

    def open_page() -> None:
        want_prices(session, item.id, now=NOW)
        session.commit()

    search.on_post = open_page
    assert service(session, search).request(10) == 1
    check = session.get(FragrancePriceCheck, item.id)
    assert check is not None and check.task_id == "0"


def test_an_unfinished_search_waits_and_a_failed_one_is_let_go(session: Session) -> None:
    item = scent(session, "Amber")
    search = FakeSearch()
    search.ready = False
    prices = service(session, search)
    summary = prices.refresh(limit=5)
    assert (summary["requested"], summary["waiting"]) == (1, 1)

    search.error = "search_unavailable"
    assert prices.collect()["failed"] == 0
    search.error = "search_failed_40501"
    assert prices.collect()["failed"] == 1
    check = session.get(FragrancePriceCheck, item.id)
    assert check is not None and check.task_id is None and check.tried_at is not None
    # No shop was searched, so the page must not say that one was.
    assert check.checked_at is None


def test_a_saved_result_shows_the_current_picture_and_price(session: Session) -> None:
    item = scent(session, "Amber", cutout_code="amber-old")
    saved = {"modes": [to_fragrance_summary(item)]}
    item.cutout_code = None
    item.price_from, item.price_from_shop = Decimal(98), "Shop"
    item.price_seen_at = datetime.now(UTC)
    session.flush()
    bring_up_to_date(session, saved)
    summary = saved["modes"][0]
    assert (summary.cutout_code, summary.price_from, summary.price_from_shop) == (
        None,
        "98.00",
        "Shop",
    )


def test_old_prices_are_hidden_even_when_nobody_collects_new_ones(session: Session) -> None:
    item = scent(session, "Amber", price_from=Decimal(98), price_from_shop="Shop")
    user = make_user(session, email="prices@example.test")
    session.add(FragrancePriceCheck(fragrance_id=item.id, checked_at=NOW))
    details = FragranceService(FragranceRepository(session))
    for age, price in ((10, "98.00"), (200, None)):
        seen_at = datetime.now(UTC) - timedelta(days=age)
        item.price_seen_at = seen_at
        session.merge(
            FragranceOffer(
                fragrance_id=item.id,
                shop="Shop",
                size_ml=Decimal(100),
                price=Decimal(98),
                seen_at=seen_at,
            )
        )
        session.flush()
        detail = details.get(user.id, item.id)
        assert detail.price_from == price
        assert len(detail.offers) == (price is not None)


def test_offers_that_have_grown_old_are_dropped(session: Session) -> None:
    item = scent(session, "Amber", price_from=Decimal(98), price_from_shop="Shop")
    session.add(
        FragranceOffer(
            fragrance_id=item.id,
            shop="Shop",
            size_ml=Decimal(100),
            price=Decimal(98),
            seen_at=NOW - timedelta(days=200),
        )
    )
    session.flush()
    service(session, FakeSearch()).refresh(limit=0)
    session.expire_all()
    assert item.price_from is None
    assert session.scalars(select(FragranceOffer)).all() == []


def test_shop_photos_are_kept_for_fragrances_without_a_picture(session: Session) -> None:
    house = make_brand(session, name="Aedes")
    plain = scent(session, "Vetiver", brand=house, image_url="https://shop.example/old.jpg")
    pictured = scent(
        session,
        "Iris",
        brand=house,
        image_url="https://fimgs.net/mdimg/perfume/375x500.12.jpg",
        popularity_score=9,
    )
    scent(session, "Musk", brand=house, cutout_code="aedes-musk-1")
    run = CatalogImportRun(started_at=NOW, status="succeeded", inputs={}, counts={})
    session.add(run)
    session.flush()
    for item in (plain, pictured):
        session.add(
            FragranceSource(
                fragrance_id=item.id,
                source="parfumo",
                source_record_id=f"Aedes/{item.name}",
                field_origins={},
                import_run_id=run.id,
            )
        )
    session.flush()
    search = FakeSearch(
        {
            f"Aedes {name} Eau de Parfum": [
                offer(f"Aedes {name} Eau de Parfum 50ml", "70", "Sephora", "https://i.example/a"),
                offer(f"Aedes {name} Eau de Parfum 100ml", "98", "Macy's", "https://i.example/b"),
                offer(f"Aedes {name} Eau de Parfum 100ml", "99", "Ulta", "https://i.example/b"),
                offer(f"Aedes {name} Eau de Parfum 100ml", "99", "Nordstrom"),
            ]
            for name in ("Vetiver", "Iris")
        }
    )
    picky = PriceService(
        session, search, monthly_budget_usd=1, without_picture=True, clock=lambda: NOW
    )
    assert picky.due(10) == [plain.id]
    prices = service(session, search)
    prices.request(10)
    prices.collect()

    photos = list(shop_photos(session))
    assert [photo["image_url"] for photo in photos] == [
        "https://i.example/b",
        "https://i.example/a",
    ]
    assert photos[0] == {
        "source": "parfumo",
        "record": "Aedes/Vetiver",
        "name": "Vetiver",
        "house": "Aedes",
        "image_url": "https://i.example/b",
        "page_url": "https://shop.example/x",
    }


def answer(**payload: object) -> httpx.MockTransport:
    text = json.dumps({"status_code": 20000, **payload})
    return httpx.MockTransport(lambda _: httpx.Response(200, text=text))


def test_searches_are_posted_with_their_place_and_cost() -> None:
    seen: list[httpx.Request] = []

    def handle(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(
            200,
            json={
                "status_code": 20000,
                "cost": 0.001,
                "tasks": [
                    {"id": "b", "status_code": 20100, "data": {"tag": "1"}},
                    {"id": "a", "status_code": 40501, "data": {"tag": "0"}},
                ],
            },
        )

    search = DataForSeoSearch("me:secret", transport=httpx.MockTransport(handle))
    posted = search.post(["100% Love", "Amber + Oud"])
    assert posted == PostedSearches([None, "b"], 1_000, frozenset({0}))
    body = json.loads(seen[0].content)
    assert [task["keyword"] for task in body] == ["100%25 Love", "Amber %2B Oud"]
    assert seen[0].headers["authorization"].startswith("Basic ")


@pytest.mark.parametrize("cost", [None, "free", float("nan"), -1])
def test_a_cost_that_cannot_be_read_is_unknown_not_nothing(cost: object) -> None:
    transport = httpx.MockTransport(
        lambda _: httpx.Response(
            200, text=json.dumps({"status_code": 20000, "cost": cost, "tasks": []})
        )
    )
    assert DataForSeoSearch("a:b", transport=transport).post(["Amber"]).cost_microusd is None


def test_only_unpaid_whole_prices_are_read() -> None:
    entry = {
        "type": "google_shopping_serp",
        "title": "Amber",
        "seller": "Shop",
        "price": 98.5,
        "currency": "USD",
        "shopping_url": "https://www.google.com/shopping/1",
        "tags": ["Amber"],
        "product_images": ["https://i.example/1", "https://i.example/2"],
        "snippet": "Used",
    }
    items = [
        entry,
        {**entry, "price_multiplier": 12},
        {**entry, "type": "google_shopping_paid"},
        {**entry, "seller": None},
        {**entry, "price": float("nan")},
        {
            "type": "google_shopping_carousel",
            "items": [{**entry, "shopping_url": "javascript:1", "product_images": []}],
        },
    ]
    task = {"status_code": 20000, "result": [{"items": items}]}
    found = DataForSeoSearch("a:b", transport=answer(tasks=[task])).collect("1")
    assert found is not None
    assert [(one.price, one.url, one.remarks, one.image_url) for one in found] == [
        (
            Decimal("98.50"),
            "https://www.google.com/shopping/1",
            "Used Amber",
            "https://i.example/1",
        ),
        (Decimal("98.50"), None, "Used Amber", None),
    ]


@pytest.mark.parametrize(("code", "found"), [(40602, None), (40102, [])])
def test_a_search_can_be_running_or_find_nothing(code: int, found: list[Listing] | None) -> None:
    search = DataForSeoSearch("a:b", transport=answer(tasks=[{"status_code": code}]))
    assert search.collect("1") == found


@pytest.mark.parametrize(
    ("code", "lost"), [(40401, True), (40103, True), (40202, False), (50000, False)]
)
def test_a_paid_search_is_given_up_only_when_it_is_really_gone(code: int, lost: bool) -> None:
    search = DataForSeoSearch("a:b", transport=answer(tasks=[{"status_code": code}]))
    with pytest.raises(ShoppingSearchError) as caught:
        search.collect("1")
    assert str(caught.value).startswith("search_failed") is lost


def test_errors_never_repeat_what_the_service_said() -> None:
    transport = httpx.MockTransport(lambda _: httpx.Response(401, json={"message": "me:secret"}))
    with pytest.raises(ShoppingSearchError) as caught:
        DataForSeoSearch("me:secret", transport=transport).collect("1")
    assert "secret" not in str(caught.value)


def test_lists_load_everything_a_card_shows(session: Session) -> None:
    """A column missing from a list's query is read again for every fragrance in it."""
    item_id = scent(session, "Amber").id
    user_id = make_user(session, email="lists@example.test").id
    session.commit()
    loads: list[Callable[[], Sequence[Fragrance]]] = [
        lambda: DiscoveryRepository(session).candidates(user_id),
        lambda: FragranceRepository(session).search(user_id, query="Amber", limit=5),
    ]
    for load in loads:
        session.expunge_all()
        (found,) = load()
        # Detached, so anything that was not loaded raises.
        session.expunge_all()
        assert to_fragrance_summary(found).id == item_id
