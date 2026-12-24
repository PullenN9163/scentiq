from decimal import Decimal

from domain_fixtures import make_brand, make_collection_item, make_fragrance, make_user
from sqlalchemy.orm import Session

from scentiq_api.models import Fragrance
from scentiq_api.repositories import InsightsRepository
from scentiq_api.services import InsightsService


def test_costs_come_from_the_prices_a_member_entered(session: Session) -> None:
    user = make_user(session, email="prices@example.test")
    dior, creed = make_brand(session, name="Dior"), make_brand(session, name="Creed")
    woody = make_fragrance(session, brand=dior, name="Woody", accords=("woody",))
    fresh = make_fragrance(session, brand=creed, name="Fresh", accords=("fresh",))
    gift = make_fragrance(session, brand=dior, name="Gift")
    unpriced = make_fragrance(session, brand=creed, name="Unpriced")
    wished = make_fragrance(session, brand=creed, name="Wished")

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
    own(fresh, 50, "200", left=50)
    own(gift, 50, "0", left=25)
    own(unpriced, 100, left=100)
    own(wished, 100, "999", status="wishlist")

    costs = InsightsService(InsightsRepository(session)).for_user(user.id).costs
    assert costs is not None
    assert costs.bottles == 4
    assert (costs.paid.total, costs.paid.bottles) == ("300.00", 3)
    # Half of a bottle that cost 100, and a full one that cost 200.
    assert (costs.left.total, costs.left.bottles) == ("250.00", 2)
    # The gift cost nothing, so it does not lower either average.
    assert (costs.average_per_bottle, costs.average_per_ml) == ("150.00", "2.00")
    assert [(one.label, one.total, one.bottles) for one in costs.by_house] == [
        ("Creed", "200.00", 1),
        ("Dior", "100.00", 1),
    ]
    assert {one.label.split("-")[0].casefold() for one in costs.by_accord} == {"woody", "fresh"}
    assert [
        (one.fragrance_name, one.cost, one.per_ml, one.value_left) for one in costs.entries
    ] == [
        ("Fresh", "200.00", "4.00", "200.00"),
        ("Woody", "100.00", "1.00", "50.00"),
        ("Gift", "0.00", None, None),
        ("Unpriced", None, None, None),
    ]


def test_an_empty_shelf_has_costs_of_nothing(session: Session) -> None:
    user = make_user(session, email="prices@example.test")
    costs = InsightsService(InsightsRepository(session)).for_user(user.id).costs
    assert costs is not None
    assert costs.paid.total == "0.00" and costs.average_per_bottle is None and costs.entries == []
