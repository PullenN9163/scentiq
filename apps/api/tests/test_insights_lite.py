from domain_fixtures import make_brand, make_collection_item, make_fragrance, make_user, make_wear
from sqlalchemy.orm import Session

from scentiq_api.repositories import InsightsRepository
from scentiq_api.services import InsightsService


def test_the_light_summary_agrees_with_the_full_report(session: Session) -> None:
    user = make_user(session, email="lite@example.test")
    brand = make_brand(session, name="Lite House")
    items = []
    for index in range(6):
        fragrance = make_fragrance(
            session,
            brand=brand,
            name=f"Lite {index}",
            accords=("woody", "fresh") if index % 2 else ("amber",),
            seasons=("fall",),
        )
        items.append(
            make_collection_item(
                session, user=user, fragrance=fragrance, purchase_price="50.00", user_rating=4
            )
        )
    make_wear(session, user=user, item=items[0], days_ago=3)
    session.flush()

    service = InsightsService(InsightsRepository(session))
    full = service.for_user(user.id)
    light = service.totals_for_user(user.id, with_accords=True)
    bare = service.totals_for_user(user.id)

    for field in (
        "total_items",
        "owned_items",
        "wishlist_items",
        "retired_items",
        "custom_items",
        "total_purchase_value",
        "priced_items",
        "average_rating",
        "rated_items",
        "total_wears",
        "wears_last_30_days",
        "distinct_fragrances_worn",
    ):
        assert getattr(light, field) == getattr(full, field), field
    assert light.accords == full.accords
    assert bare.accords == []
    assert light.most_worn == [] and light.redundancy_pairs == []


def test_dashboard_header_uses_one_scoped_query_without_multiplying_wears(session: Session) -> None:
    from sqlalchemy import event

    from scentiq_api.models import CalendarConnection, UserPreference

    user = make_user(session, email="header@example.test")
    empty = make_user(session, email="empty@example.test")
    brand = make_brand(session, name="Header House")
    fragrance = make_fragrance(session, brand=brand, name="Custom", owner_user_id=user.id)
    item = make_collection_item(
        session, user=user, fragrance=fragrance, purchase_price="12.34", user_rating=4
    )
    for days in (1, 2, 45):
        make_wear(session, user=user, item=item, days_ago=days)
    session.add(
        CalendarConnection(
            user_id=user.id,
            provider="google",
            account_email=user.email,
            status="reauth_required",
            encrypted_refresh_token="fixture",
            scopes="calendar",
        )
    )
    session.add(UserPreference(user_id=user.id, maximum_sprays=3))
    session.flush()
    service = InsightsService(InsightsRepository(session))
    statements = []

    def record(_conn: object, _cursor: object, statement: str, *_args: object) -> None:
        statements.append(statement)

    engine = session.get_bind()
    event.listen(engine, "before_cursor_execute", record)
    try:
        me, summary, connected = service.dashboard_header(user.id)
        other, blank, other_connected = service.dashboard_header(empty.id)
    finally:
        event.remove(engine, "before_cursor_execute", record)
    assert len(statements) == 2
    assert connected is True
    assert other_connected is False
    assert me.preferences.maximum_sprays == 3
    assert summary.total_items == summary.owned_items == summary.custom_items == 1
    assert summary.total_purchase_value == "12.34"
    assert summary.average_rating == 4
    assert summary.total_wears == 3
    assert summary.wears_last_30_days == 2
    assert summary.distinct_fragrances_worn == 1
    assert other.email == empty.email
    assert other.preferences.maximum_sprays is None
    assert blank.total_items == blank.custom_items == blank.total_wears == 0
    assert blank.total_purchase_value is None
    assert blank.average_rating is None
