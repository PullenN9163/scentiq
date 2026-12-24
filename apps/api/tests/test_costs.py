from datetime import UTC, datetime
from decimal import Decimal

from domain_fixtures import make_brand, make_collection_item, make_fragrance, make_user
from sqlalchemy.orm import Session

from scentiq_api.models import Fragrance, FragranceOffer
from scentiq_api.repositories import InsightsRepository
from scentiq_api.services import InsightsService
from scentiq_api.services.costs import shop_price


def sold(session: Session, item: Fragrance, *offers: tuple[str, int, str]) -> None:
    session.add_all(
        FragranceOffer(
            fragrance_id=item.id,
            shop=shop,
            size_ml=Decimal(size),
            price=Decimal(price),
            seen_at=datetime.now(UTC),
        )
        for shop, size, price in offers
    )
    session.flush()


def test_costs_keep_real_and_estimated_prices_apart(session: Session) -> None:
    user = make_user(session, email="prices@example.test")
    dior, creed = make_brand(session, name="Dior"), make_brand(session, name="Creed")
    woody = make_fragrance(session, brand=dior, name="Woody", accords=("woody",))
    fresh = make_fragrance(session, brand=creed, name="Fresh", accords=("fresh",))
    gift = make_fragrance(session, brand=dior, name="Gift")
    rare = make_fragrance(session, brand=creed, name="Rare")
    wished = make_fragrance(session, brand=creed, name="Wished")
    sold(session, woody, ("Sephora", 100, "150"), ("Macy's", 100, "140"), ("Shop", 50, "80"))
    sold(session, fresh, ("FragranceNet", 50, "200"))
    # Only another size of this one is on sale, which says nothing certain about it.
    sold(session, rare, ("Shop", 30, "60"))

    def own(
        item: Fragrance,
        size: int,
        price: str | None = None,
        *,
        left: int | None = None,
        status: str = "owned",
    ) -> None:
        entry = make_collection_item(
            session, user=user, fragrance=item, purchase_price=price, status=status
        )
        entry.bottle_size_ml = Decimal(size)
        entry.remaining_ml = None if left is None else Decimal(left)
        session.flush()

    own(woody, 100, "100", left=50)
    own(fresh, 50, left=50)
    own(gift, 50, "0", left=25)
    own(rare, 100)
    own(wished, 100, "999", status="wishlist")

    costs = InsightsService(InsightsRepository(session)).for_user(user.id).costs
    assert costs is not None
    assert costs.bottles == 4
    assert (costs.paid.total, costs.paid.bottles) == ("100.00", 2)
    assert (costs.estimated.total, costs.estimated.bottles) == ("200.00", 1)
    assert (costs.cost.total, costs.cost.bottles) == ("300.00", 3)
    assert (costs.today.total, costs.today.bottles) == ("340.00", 2)
    # Half of a bottle that costs 140 today, and a full one that costs 200.
    assert (costs.left.total, costs.left.bottles) == ("270.00", 2)
    # The gift cost nothing, so it does not lower either average.
    assert (costs.average_per_bottle, costs.average_per_ml) == ("150.00", "2.00")
    assert [(one.label, one.total, one.bottles) for one in costs.by_house] == [
        ("Creed", "200.00", 1),
        ("Dior", "100.00", 1),
    ]
    assert {one.label.split("-")[0].casefold() for one in costs.by_accord} == {"woody", "fresh"}
    assert [(one.fragrance_name, one.cost, one.estimated, one.shop) for one in costs.entries] == [
        ("Fresh", "200.00", True, "FragranceNet"),
        ("Woody", "100.00", False, "Macy's"),
        ("Gift", "0.00", False, None),
        ("Rare", None, False, None),
    ]
    assert [one.value_left for one in costs.entries] == ["200.00", "70.00", None, None]


def test_an_empty_shelf_has_costs_of_nothing(session: Session) -> None:
    user = make_user(session, email="prices@example.test")
    costs = InsightsService(InsightsRepository(session)).for_user(user.id).costs
    assert costs is not None
    assert costs.cost.total == "0.00" and costs.average_per_bottle is None and costs.entries == []


def test_a_bottle_is_valued_at_its_own_size_before_a_nearby_one() -> None:
    def offer(shop: str, size: int, price: int) -> FragranceOffer:
        return FragranceOffer(shop=shop, size_ml=Decimal(size), price=Decimal(price))

    near, exact, dearer = offer("B", 95, 80), offer("A", 100, 120), offer("C", 100, 130)
    assert shop_price(Decimal(100), [near, dearer, exact]) is exact
    assert shop_price(Decimal(100), [near]) is near
    assert shop_price(Decimal(50), [near, exact]) is None
