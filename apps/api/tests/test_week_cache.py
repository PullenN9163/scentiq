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
        assert router._week_key(first, before) != router._week_key(first, after)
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
