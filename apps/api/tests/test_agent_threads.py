"""Saved Scentinel chats belong to one member, survive a dropped stream and can be deleted."""

import asyncio
import json
from collections.abc import AsyncIterator, Iterator
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from domain_fixtures import make_brand, make_collection_item, make_fragrance, make_user, make_wear
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from scentiq_api.agent.evidence import MAX_EVIDENCE_CHARS, evidence, follow_ups, narrate
from scentiq_api.agent.policy import needs_member_data
from scentiq_api.agent.provider import BudgetExhausted
from scentiq_api.agent.tools import AgentTools
from scentiq_api.api.v1.agent import create_agent_router
from scentiq_api.auth import AuthenticatedUser
from scentiq_api.config import Settings
from scentiq_api.errors import ApiError, handle_api_error
from scentiq_api.models import User
from scentiq_api.models.agent_threads import AgentMessage, AgentThread
from scentiq_api.schemas.agent import AgentChatRequest
from scentiq_api.services.agent import AgentService
from scentiq_api.services.agent_starters import starters
from scentiq_api.services.agent_threads import (
    MAX_MESSAGES,
    AgentThreadService,
    shown_names,
    thread_title,
)
from scentiq_api.services.fragrances import to_fragrance_summary


def client_for(session: Session, user: User) -> TestClient:
    identity = AuthenticatedUser(
        user_id=user.id, email=user.email, display_name="Member", lifecycle_state="active"
    )
    session.commit()

    def get_session() -> Iterator[Session]:
        yield session

    app = FastAPI()
    app.add_exception_handler(ApiError, handle_api_error)
    app.include_router(
        create_agent_router(get_session, lambda: identity, Settings(AGENT_ENABLED=False))
    )
    return TestClient(app)


def ask(client: TestClient, message: str, **extra: Any) -> list[dict[str, Any]]:
    response = client.post("/agent/chat", json={"message": message, "save": True, **extra})
    assert response.status_code == 200, response.text
    return [json.loads(line) for line in response.text.splitlines()]


def finish(service: AgentThreadService, message_id: UUID, content: str, **extra: Any) -> None:
    values: dict[str, Any] = {
        "cards": [],
        "steps": [],
        "suggestions": [],
        "status": "complete",
        "grounded": True,
        **extra,
    }
    service.finish(message_id, content=content, **values)


def test_an_answer_is_saved_with_its_cards_steps_and_suggestions(session: Session) -> None:
    user = make_user(session, email="saved@example.com")
    with client_for(session, user) as client:
        events = ask(client, "What do I wear the most, my most worn bottles?")
        assert events[0]["type"] == "thread"
        assert events[-1]["type"] == "done"
        assert any(event["type"] == "suggestions" for event in events)
        thread_id = events[0]["thread"]["id"]

        listed = client.get("/agent/threads").json()
        assert [row["id"] for row in listed] == [thread_id]
        question, answer = client.get(f"/agent/threads/{thread_id}").json()["messages"]
        assert question["id"] == events[0]["user_message_id"]
        assert answer["id"] == events[0]["message_id"]
        # No model is configured here, so the answer is marked as the engine's own.
        assert answer["status"] == "fallback"
        assert answer["content"] == "".join(
            event["delta"] for event in events if event["type"] == "text_delta"
        )
        assert answer["cards"] == [event["card"] for event in events if event["type"] == "card"]
        assert answer["steps"][0]["tool"] == "get_collection_insights"
        assert answer["suggestions"]


def test_an_unsaved_chat_keeps_nothing_and_never_sees_new_events(session: Session) -> None:
    user = make_user(session, email="unsaved@example.com")
    with client_for(session, user) as client:
        response = client.post("/agent/chat", json={"message": "most worn"})
        kinds = {json.loads(line)["type"] for line in response.text.splitlines()}
        assert not kinds & {"thread", "suggestions"}
        assert client.get("/agent/threads").json() == []


def test_threads_are_private_to_their_member(session: Session) -> None:
    owner = make_user(session, email="thread-owner@example.com")
    other = make_user(session, email="thread-other@example.com")
    with client_for(session, owner) as client:
        thread_id = ask(client, "most worn")[0]["thread"]["id"]
    with client_for(session, other) as client:
        path = f"/agent/threads/{thread_id}"
        assert client.get("/agent/threads").json() == []
        assert client.get(path).status_code == 404
        assert client.patch(path, json={"title": "Mine"}).status_code == 404
        assert client.delete(path).status_code == 404
        response = client.post(
            "/agent/chat", json={"message": "hello", "save": True, "thread_id": thread_id}
        )
        assert response.status_code == 404
        # Deleting everything only ever means your own.
        assert client.delete("/agent/threads").status_code == 204
    with client_for(session, owner) as client:
        assert len(client.get(f"/agent/threads/{thread_id}").json()["messages"]) == 2


def test_rename_and_delete_one_or_all(session: Session) -> None:
    user = make_user(session, email="tidy@example.com")
    with client_for(session, user) as client:
        ids = [ask(client, f"most worn {n}")[0]["thread"]["id"] for n in range(3)]
        path = f"/agent/threads/{ids[0]}"
        assert client.patch(path, json={"title": "  Favourites "}).json()["title"] == "Favourites"
        assert client.patch(path, json={"title": "  "}).status_code == 422
        assert client.delete(path).status_code == 204
        assert client.get(path).status_code == 404
        assert {row["id"] for row in client.get("/agent/threads").json()} == set(ids[1:])
        assert client.delete("/agent/threads").status_code == 204
        assert client.get("/agent/threads").json() == []
    assert session.scalar(select(func.count()).select_from(AgentMessage)) == 0


def test_editing_a_question_replaces_it_and_everything_after(session: Session) -> None:
    user = make_user(session, email="edit@example.com")
    with client_for(session, user) as client:
        first = ask(client, "most worn")
        thread_id = first[0]["thread"]["id"]
        ask(client, "what am I not wearing", thread_id=thread_id)
        again = ask(
            client,
            "How much have I spent?",
            thread_id=thread_id,
            replace_message_id=first[0]["user_message_id"],
        )
        assert again[0]["thread"]["title"] == "How much have I spent?"
        messages = client.get(f"/agent/threads/{thread_id}").json()["messages"]
        assert [row["content"] for row in messages if row["role"] == "user"] == [
            "How much have I spent?"
        ]
        # An answer is not a question, so it cannot be edited.
        response = client.post(
            "/agent/chat",
            json={
                "message": "x",
                "save": True,
                "thread_id": thread_id,
                "replace_message_id": messages[1]["id"],
            },
        )
        assert response.status_code == 404


def test_saved_history_reaches_the_model_with_what_was_shown(session: Session) -> None:
    user = make_user(session, email="history@example.com")
    service = AgentThreadService(session)
    first = service.begin(user.id, "What should I wear?")
    scent = {"fragrance": {"name": "Aventus", "brand": {"name": "Creed"}}}
    finish(
        service, first.message_id, "Wear it.", cards=[{"kind": "recommendation", "data": [scent]}]
    )
    session.expire_all()
    second = service.begin(user.id, "Why that one?", thread_id=first.thread.id)
    assert [turn["role"] for turn in second.history] == ["user", "assistant"]
    assert "Aventus by Creed" in second.history[1]["content"]
    # A third question sees both earlier ones, but not the unfinished answer.
    third = service.begin(user.id, "And tomorrow?", thread_id=first.thread.id)
    assert [turn["content"] for turn in third.history if turn["role"] == "user"] == [
        "What should I wear?",
        "Why that one?",
    ]


def test_history_and_length_are_bounded(session: Session) -> None:
    user = make_user(session, email="long@example.com")
    service = AgentThreadService(session)
    exchange = service.begin(user.id, "x" * 2000)
    for _ in range(MAX_MESSAGES // 2 - 1):
        exchange = service.begin(user.id, "x" * 2000, thread_id=exchange.thread.id)
    assert sum(len(turn["content"]) for turn in exchange.history) <= 10000
    with pytest.raises(ApiError, match="full"):
        service.begin(user.id, "one more", thread_id=exchange.thread.id)


def test_a_lost_answer_reads_as_stopped(session: Session) -> None:
    user = make_user(session, email="lost@example.com")
    service = AgentThreadService(session)
    exchange = service.begin(user.id, "Hello")
    assert service.get(user.id, exchange.thread.id).messages[1].status == "pending"
    row = session.get_one(AgentMessage, exchange.message_id)
    row.created_at = datetime.now(UTC) - timedelta(minutes=10)
    session.flush()
    session.expire_all()
    assert service.get(user.id, exchange.thread.id).messages[1].status == "stopped"


def test_a_saved_card_shows_the_current_picture(session: Session) -> None:
    user = make_user(session, email="cards@example.com")
    item = make_fragrance(session, brand=make_brand(session, name="House"), name="Amber")
    item.cutout_code = "amber-old"
    session.flush()
    saved = to_fragrance_summary(item).model_dump(mode="json")
    saved["similar"] = [dict(saved)]
    service = AgentThreadService(session)
    exchange = service.begin(user.id, "Hello")
    cards = [{"kind": "discover", "data": {"items": [{"fragrance": saved}]}}]
    finish(service, exchange.message_id, "Here", cards=cards)
    item.cutout_code = None
    session.flush()
    session.expire_all()
    shown = service.get(user.id, exchange.thread.id).messages[1].cards[0].data
    fragrance = shown["items"][0]["fragrance"]
    assert fragrance["cutout_code"] is None and fragrance["similar"][0]["cutout_code"] is None


def test_a_stopped_stream_keeps_what_was_said(session: Session) -> None:
    from scentiq_api.api.v1.agent import Recording

    user = make_user(session, email="stopped@example.com")
    service = AgentThreadService(session)
    exchange = service.begin(user.id, "Hello")
    session.commit()
    recording = Recording(session.get_bind(), exchange)
    recording.add({"type": "text_delta", "delta": "Half an "})
    recording.save()
    session.expire_all()
    answer = service.get(user.id, exchange.thread.id).messages[1]
    assert (answer.status, answer.content) == ("stopped", "Half an")


def test_saving_into_a_deleted_chat_brings_nothing_back(session: Session) -> None:
    user = make_user(session, email="gone@example.com")
    service = AgentThreadService(session)
    exchange = service.begin(user.id, "Hello")
    service.delete(user.id, exchange.thread.id)
    finish(service, exchange.message_id, "Too late")
    assert session.scalar(select(func.count()).select_from(AgentMessage)) == 0


def test_deleting_the_account_deletes_its_chats(session: Session) -> None:
    user = make_user(session, email="leaving@example.com")
    AgentThreadService(session).begin(user.id, "Hello")
    session.commit()
    session.delete(user)
    session.commit()
    assert session.scalar(select(func.count()).select_from(AgentThread)) == 0
    assert session.scalar(select(func.count()).select_from(AgentMessage)) == 0


def test_titles_and_shown_names() -> None:
    assert thread_title("  Plan   my week ") == "Plan my week"
    long = thread_title("What should I wear to a long dinner in the rain, and what goes with it?")
    assert long.endswith("…")
    assert len(long) <= 61
    scent = {"name": "Aventus", "brand": {"name": "Creed"}}
    assert shown_names([{"data": [{"fragrance": scent}, {"items": [scent]}]}]) == [
        "Aventus by Creed"
    ]


class Script:
    """A model that says each round's events and records what it was offered."""

    deployment = "test"

    def __init__(self, *rounds: list[dict[str, Any]] | Exception) -> None:
        self.rounds = list(rounds)
        self.choices: list[str] = []
        self.inputs: list[list[dict[str, Any]]] = []

    async def stream(
        self, messages: list[dict[str, Any]], *_: Any, tool_choice: str
    ) -> AsyncIterator[dict[str, Any]]:
        self.choices.append(tool_choice)
        self.inputs.append(list(messages))
        current = self.rounds[min(len(self.choices), len(self.rounds)) - 1]
        if isinstance(current, Exception):
            raise current
        for event in current:
            yield event


def says(text: str) -> dict[str, Any]:
    return {"type": "text_delta", "delta": text}


def calls(name: str, arguments: str = "{}") -> dict[str, Any]:
    return {"type": "function_call", "name": name, "arguments": arguments, "call_id": "call"}


def run(
    session: Session, user: User, provider: Script | None, message: str
) -> list[dict[str, Any]]:
    session.commit()
    service = AgentService(AgentTools(session, user.id), provider)

    async def consume() -> list[dict[str, Any]]:
        return [event async for event in service.chat(AgentChatRequest(message=message))]

    return asyncio.run(consume())


def test_general_knowledge_needs_no_lookup_and_says_so(session: Session) -> None:
    user = make_user(session, email="general@example.com")
    provider = Script([says("Parfum has more oil.")])
    events = run(session, user, provider, "What is the difference between EDT and EDP?")
    assert provider.choices == ["auto"]
    assert says("Parfum has more oil.") in events
    assert not any(event["type"] in {"card", "fallback"} for event in events)
    assert events[-1] == {"type": "done", "grounded": False}


@pytest.mark.parametrize(
    ("message", "personal"),
    [
        ("What should I wear today?", True),
        ("Plan my week", True),
        ("What do I own that is smoky?", True),
        ("What is the difference between EDT and EDP?", False),
        ("How does layering fragrances work?", False),
    ],
)
def test_questions_about_the_member_must_look_something_up(message: str, personal: bool) -> None:
    assert needs_member_data(message) is personal


def test_a_rejected_lookup_is_explained_to_the_model(session: Session) -> None:
    user = make_user(session, email="retry@example.com")
    provider = Script(
        [calls("get_collection", '{"user_id":"x"}')],
        [calls("get_collection")],
        [says("Your shelf is empty.")],
    )
    events = run(session, user, provider, "What is on my shelf?")
    assert "error" in provider.inputs[1][-1]["output"]
    assert not any(event["type"] == "fallback" for event in events)
    assert says("Your shelf is empty.") in events


def test_the_last_round_must_answer(session: Session) -> None:
    user = make_user(session, email="rounds@example.com")
    provider = Script([calls("get_collection")])
    run(session, user, provider, "What is on my shelf?")
    assert provider.choices == ["required", "auto", "auto", "none"]


def test_an_exhausted_allowance_says_so_and_still_answers(session: Session) -> None:
    user = make_user(session, email="allowance@example.com")
    events = run(session, user, Script(BudgetExhausted("budget")), "most worn")
    label = next(event["label"] for event in events if event["type"] == "fallback")
    assert "allowance" in label
    assert any(event["type"] == "card" for event in events)


def test_an_outage_answers_in_words_from_the_engine(session: Session) -> None:
    user = make_user(session, email="outage@example.com")
    brand = make_brand(session, name="Outage House")
    for name in ("Amber Coat", "Citrus Coat"):
        make_collection_item(
            session, user=user, fragrance=make_fragrance(session, brand=brand, name=name)
        )
    for message, expected in (
        ("Suggest a blend from my shelf", "Coat"),
        ("What should I wear today?", "Wear **"),
        ("What am I not wearing?", "Coat"),
        ("Hello there", "I can still help"),
    ):
        events = run(session, user, None, message)
        text = "".join(event.get("delta", "") for event in events)
        assert expected in text, message


def test_catalog_search_finds_by_name_and_hides_other_members(session: Session) -> None:
    user = make_user(session, email="search@example.com")
    other = make_user(session, email="search-other@example.com")
    brand = make_brand(session, name="Search House")
    make_fragrance(session, brand=brand, name="Harbour Light")
    make_fragrance(session, brand=brand, name="Harbour Secret", owner_user_id=other.id)
    session.commit()
    found = AgentTools(session, user.id).execute("search_catalog", '{"query":"harbour"}')
    assert [row["fragrance"]["name"] if "fragrance" in row else row["name"] for row in found] == [
        "Harbour Light"
    ]


def test_evidence_is_compact_and_valid() -> None:
    rows = [
        {
            "fragrance": {
                "id": str(uuid4()),
                "name": f"Scent {n}",
                "brand": {"id": str(uuid4()), "name": "House"},
                "image_url": "https://example.com/" + "x" * 300,
                "description": "words " * 100,
            }
        }
        for n in range(60)
    ]
    text = evidence(rows)
    assert len(text) <= MAX_EVIDENCE_CHARS
    parsed = json.loads(text)
    assert "total" not in parsed and parsed["showing_first"] == len(parsed["rows"]) < 60
    assert parsed["rows"][0]["fragrance"]["brand"] == "House"
    assert "image_url" not in text


def test_plain_words_handle_empty_results() -> None:
    for name in (
        "get_today_recommendations",
        "get_week_plan",
        "get_layering_suggestions",
        "get_discover_recommendations",
        "search_catalog",
        "get_neglected_fragrances",
        "get_collection_insights",
        "get_collection",
    ):
        empties: tuple[Any, ...] = ([], {})
        for empty in empties:
            assert narrate(name, empty)
            assert len(follow_ups([(name, empty)])) <= 3


def test_starters_use_the_shelf(session: Session) -> None:
    user = make_user(session, email="starters@example.com")
    assert len(starters(session, user.id)) == 4
    brand = make_brand(session, name="Starter House")
    worn = make_collection_item(
        session, user=user, fragrance=make_fragrance(session, brand=brand, name="Daily")
    )
    make_collection_item(
        session, user=user, fragrance=make_fragrance(session, brand=brand, name="Dusty")
    )
    make_collection_item(
        session,
        user=user,
        fragrance=make_fragrance(session, brand=brand, name="Wanted"),
        status="wishlist",
    )
    make_wear(session, user=user, item=worn, days_ago=1)
    monday = datetime.combine(date(2026, 12, 21), datetime.min.time(), UTC) + timedelta(hours=12)
    labels = [item.label for item in starters(session, user.id, now=monday)]
    assert labels == [
        "What should I wear today?",
        "Plan my week",
        "Bring back Dusty",
        "Blend with Daily",
    ]
    friday = monday + timedelta(days=4)
    assert starters(session, user.id, now=friday)[1].label == "Sort out my weekend"
