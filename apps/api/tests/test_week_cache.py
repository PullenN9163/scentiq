from uuid import uuid4

from domain_fixtures import make_user
from sqlalchemy.orm import Session

from scentiq_api.api.v1 import wear_recommendations as router
from scentiq_api.repositories import HybridJobRepository


def test_committed_actions_invalidate_only_the_members_week(session: Session) -> None:
    first = make_user(session, email="first@example.test").id
    second = make_user(session, email="second@example.test").id
    session.commit()
    repository = HybridJobRepository(session)
    before = repository.wear_cache_version(first)
    other = repository.wear_cache_version(second)
    repository.invalidate_wear_cache(first)
    session.commit()
    with Session(session.get_bind()) as reader:
        replica = HybridJobRepository(reader)
        after = replica.wear_cache_version(first)
        assert router._plan_key(first, before) != router._plan_key(first, after)
        assert replica.wear_cache_version(second) == other
        assert replica.current_input_version(first) == before[0]
    repository.invalidate_wear_cache(first)
    session.rollback()
    assert repository.wear_cache_version(first) == after


def test_saturated_background_cache_skips_work_without_opening_session() -> None:
    from unittest.mock import Mock

    open_session = Mock()
    active = {uuid4() for _ in range(router._MAX_WARMERS)}
    router._WARMING.update(active)
    try:
        router._warm_week(open_session, uuid4())
        open_session.assert_not_called()
    finally:
        router._WARMING.difference_update(active)


def test_today_cache_respects_member_actions_direct_wears_and_calendars(session: Session) -> None:
    from unittest.mock import Mock

    from domain_fixtures import make_brand, make_collection_item, make_fragrance, make_wear
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from scentiq_api.auth import AuthenticatedUser
    from scentiq_api.models.planning import CalendarConnection

    owner = make_user(session, email="owner@example.test")
    other = make_user(session, email="other@example.test")
    brand = make_brand(session, name="Cache")
    item = make_collection_item(
        session, user=owner, fragrance=make_fragrance(session, brand=brand, name="Only")
    )
    session.commit()
    member = owner

    def current_user() -> AuthenticatedUser:
        return AuthenticatedUser(member.id, member.email, "Member", "active")

    app = FastAPI()
    refresh = Mock()
    app.include_router(
        router.create_wear_recommendations_router(lambda: session, current_user, refresh)
    )
    path = "/recommendations/today?warm_week=false"
    with TestClient(app) as client:
        original = client.get(path).json()
        assert client.get(path).json() == original
        refresh.assert_called_once()
        member = other
        assert client.get(path).json()["recommendations"] == []
        member = owner
        assert client.get(path).json() == original
        assert refresh.call_count == 2

        recommendation_id = original["recommendations"][0]["id"]
        decision = client.post(
            f"/recommendations/{recommendation_id}/decision", json={"action": "accepted"}
        )
        assert decision.status_code == 200
        assert client.get(path).json()["recommendations"][0]["decision"]["action"] == "accepted"
        assert refresh.call_count == 3

        make_wear(session, user=owner, item=item)
        session.commit()
        assert client.get(path).status_code == 200
        assert refresh.call_count == 4

        session.add(
            CalendarConnection(
                user_id=owner.id,
                provider="google",
                account_email=owner.email,
                encrypted_refresh_token="test",
                scopes="read",
            )
        )
        session.commit()
        assert client.get(path).status_code == client.get(path).status_code == 200
        assert refresh.call_count == 6
