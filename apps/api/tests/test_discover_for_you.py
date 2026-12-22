from collections.abc import Iterator
from typing import Any
from uuid import UUID, uuid4

from domain_fixtures import make_brand, make_collection_item, make_fragrance, make_user
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from scentiq_api.api.v1.discovery_feed import create_discovery_feed_router
from scentiq_api.api.v1.events import create_events_router
from scentiq_api.auth import AuthenticatedUser
from scentiq_api.models.learning import InteractionEvent
from scentiq_api.repositories import HybridJobRepository


def test_discover_learns_from_resolved_opens_without_sharing_or_repeating_signals(
    session: Session,
) -> None:
    member = make_user(session, email="first@example.test")
    other = make_user(session, email="second@example.test")
    brand = make_brand(session, name="Discovery samples")
    viewed = make_fragrance(session, brand=brand, name="Viewed cedar")
    woody = make_fragrance(session, brand=brand, name="Similar cedar")
    floral = make_fragrance(session, brand=brand, name="Popular rose")
    woody.rating_count, floral.rating_count = 10, 1000
    viewed.olfactory_family = woody.olfactory_family = "Woody"
    viewed.gender = woody.gender = "male"
    floral.olfactory_family, floral.gender = "Floral", "female"
    hidden = make_fragrance(session, brand=brand, name="Private")
    hidden.owner_user_id = other.id
    session.commit()

    def request_session() -> Iterator[Session]:
        with Session(session.get_bind(), expire_on_commit=False) as request:
            yield request

    def api(user_id: UUID) -> TestClient:
        def authenticated() -> AuthenticatedUser:
            return AuthenticatedUser(
                user_id=user_id,
                email="member@example.test",
                display_name="Member",
                lifecycle_state="active",
            )

        app = FastAPI()
        app.include_router(create_events_router(request_session, authenticated))
        app.include_router(
            create_discovery_feed_router(
                request_session,
                authenticated,
                catalog_version="test",
                algorithm_version="test",
                max_age_seconds=300,
            )
        )
        return TestClient(app)

    def open_scent(client: TestClient, fragrance_id: UUID) -> int:
        response = client.post(
            "/events",
            json={
                "events": [
                    {
                        "event_type": "discover_open",
                        "fragrance_ids": [str(fragrance_id)],
                    }
                ]
            },
        )
        assert response.status_code == 202, response.text
        return int(response.json()["recorded"])

    def feed(client: TestClient, **params: str) -> list[dict[str, Any]]:
        response = client.get("/discovery-feed", params=params)
        assert response.status_code == 200, response.text
        return list(response.json()["items"])

    with api(member.id) as client, api(other.id) as other_client:
        assert feed(client)[0]["fragrance"]["id"] == str(floral.id)
        assert open_scent(client, hidden.id) == open_scent(client, uuid4()) == 0
        assert open_scent(client, viewed.id) == 1
        jobs = HybridJobRepository(session)
        version = jobs.current_input_version(member.id)
        assert version == 1
        assert open_scent(client, viewed.id) == 0
        assert jobs.current_input_version(member.id) == version
        assert session.scalar(select(func.count()).select_from(InteractionEvent)) == 1
        items = feed(client)
        assert items[0]["fragrance"]["id"] == str(woody.id)
        assert "search result you opened" in items[0]["reasons"][0]
        assert str(floral.id) in {item["fragrance"]["id"] for item in items}
        assert str(hidden.id) not in {item["fragrance"]["id"] for item in items}
        assert feed(other_client)[0]["fragrance"]["id"] == str(floral.id)
        assert open_scent(other_client, floral.id) == 1
        assert feed(other_client)[0]["fragrance"]["id"] == str(floral.id)
        assert feed(client)[0]["fragrance"]["id"] == str(woody.id)
        assert feed(client, gender="female")[0]["fragrance"]["id"] == str(floral.id)

        make_collection_item(session, user=member, fragrance=woody)
        jobs.state_for_update(member.id).input_version += 1
        session.commit()
        assert str(woody.id) not in {item["fragrance"]["id"] for item in feed(client)}


def test_discover_open_cap_and_batch_dedup(session: Session) -> None:
    from scentiq_api.schemas.events import InteractionEventBatch, InteractionEventIn
    from scentiq_api.services.events import DAILY_OPEN_LIMIT, EventService

    member = make_user(session, email="cap@example.test")
    brand = make_brand(session, name="Cap")
    ids = [make_fragrance(session, brand=brand, name=str(i)).id for i in range(15)]
    service = EventService(session)

    def event(i: int, **kwargs: Any) -> InteractionEventIn:
        return InteractionEventIn(event_type="discover_open", fragrance_ids=[ids[i]], **kwargs)

    def record(*events: InteractionEventIn) -> int:
        return service.record(member.id, InteractionEventBatch(events=list(events))).recorded

    assert (
        record(event(0, context={"query": "rose"}), event(1, rating=5), event(2, subject_type="ui"))
        == 0
    )
    assert record(event(0), event(0)) == 1
    assert record(*(event(i) for i in range(14))) == DAILY_OPEN_LIMIT - 1
    assert record(event(14)) == 0
    assert HybridJobRepository(session).current_input_version(member.id) == 2


def test_collection_wishlist_and_explicit_preferences(session: Session) -> None:
    from scentiq_api.models import UserPreference
    from scentiq_api.repositories import DiscoveryRepository
    from scentiq_api.services.discovery import DiscoveryService

    brand = make_brand(session, name="Style")
    member = make_user(session, email="style@example.test")
    other = make_user(session, email="other@example.test")
    bottle = make_fragrance(session, brand=brand, name="Owned")
    cedar = make_fragrance(session, brand=brand, name="Cedar")
    rose = make_fragrance(session, brand=brand, name="Rose")
    saved = make_fragrance(session, brand=brand, name="Saved")
    bottle.olfactory_family = cedar.olfactory_family = "Woody"
    rose.olfactory_family = saved.olfactory_family = "Floral"
    cedar.gender = "unisex"
    rose.rating_count = 500
    make_collection_item(session, user=member, fragrance=bottle, user_rating=5)
    make_collection_item(session, user=other, fragrance=saved, status="wishlist")
    service = DiscoveryService(DiscoveryRepository(session))
    assert service.discover(member.id, rank_with_ai=False)[0].fragrance.id == cedar.id
    picks = service.discover(other.id, rank_with_ai=False)
    assert picks[0].fragrance.id == rose.id
    assert "wishlist" in picks[0].reasons[0]
    assert cedar.id in {item.fragrance.id for item in picks}
    session.add(
        UserPreference(user_id=other.id, liked_families=["woody"], disliked_families=["floral"])
    )
    session.flush()
    assert service.discover(other.id, rank_with_ai=False)[0].fragrance.olfactory_family == "Woody"


def test_browsing_stays_out_of_model_evidence(session: Session) -> None:
    from unittest.mock import patch

    from scentiq_api.agent.tools import AgentTools
    from scentiq_api.repositories import DiscoveryRepository
    from scentiq_api.schemas.events import InteractionEventBatch, InteractionEventIn
    from scentiq_api.services.ai_ranking import RankingResult
    from scentiq_api.services.discovery import DiscoveryService
    from scentiq_api.services.events import EventService

    member = make_user(session, email="privacy@example.test")
    scent = make_fragrance(session, brand=make_brand(session, name="Privacy"), name="Rose")
    scent.olfactory_family = "Floral"
    EventService(session).record(
        member.id,
        InteractionEventBatch(
            events=[InteractionEventIn(event_type="discover_open", fragrance_ids=[scent.id])]
        ),
    )
    with patch(
        "scentiq_api.services.discovery.rerank",
        return_value=RankingResult(
            ordered_ids=[str(scent.id)], explanations={}, generation_mode="baseline"
        ),
    ) as rank:
        rows = DiscoveryService(DiscoveryRepository(session)).discover(member.id)
        assert "search result you opened" in rows[0].reasons[0]
        advisor = AgentTools(session, member.id).execute("get_discover_recommendations", "{}")
        for payload in (str(rank.call_args_list), str(advisor)):
            assert "search result you opened" not in payload
            assert "browse:" not in payload
            assert "market:" not in payload


def test_close_browse_overlap_beats_a_common_note_and_saving_never_demotes() -> None:
    from scentiq_api.services.recommendation_scoring import discover_interest

    features = {"browse:note:musk": 1.0, "browse:note:rose": 1.0}

    def boost(notes: set[str]) -> float:
        return discover_interest(
            features,
            accords=set(),
            notes=notes,
            family=None,
            market=None,
            affinity=0,
            taste=0,
            mode="balance",
            evidence=0.5,
        )[0]

    close = boost({"musk", "rose"})
    assert close > boost({"musk", "lime"}) > 0
    features["wishlist:note:musk"] = features["wishlist:note:rose"] = 1
    assert boost({"musk", "rose"}) >= close


def test_mixed_event_batch_only_keeps_known_filter_values(session: Session) -> None:
    from scentiq_api.schemas.events import InteractionEventBatch, InteractionEventIn
    from scentiq_api.services.events import EventService

    member = make_user(session, email="batch@example.test")
    scent = make_fragrance(session, brand=make_brand(session, name="Mixed"), name="Cedar")
    result = EventService(session).record(
        member.id,
        InteractionEventBatch(
            events=[
                InteractionEventIn(event_type="discover_open", fragrance_ids=[scent.id]),
                InteractionEventIn(
                    event_type="filter_select",
                    subject_type="ui",
                    context={"mode": "balanced", "goal": "fresher", "q": "private text"},
                ),
                InteractionEventIn(
                    event_type="surprise_click",
                    subject_type="ui",
                    context={"mode": "private text", "goal": "none"},
                ),
            ]
        ),
    )
    assert result.recorded == 3
    assert {e.event_type: e.context for e in session.scalars(select(InteractionEvent))} == {
        "discover_open": {},
        "filter_select": {"mode": "balanced", "goal": "fresher"},
        "surprise_click": {"goal": "none"},
    }
