"""Authenticated NDJSON advisor and its saved threads; provider payloads stay in the service."""

import json
import logging
from collections.abc import AsyncIterator, Callable, Coroutine
from contextlib import aclosing
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response, StreamingResponse
from fastapi.routing import APIRoute
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session
from starlette.types import Message

from scentiq_api.agent.provider import AzureResponsesProvider, BudgetedProvider
from scentiq_api.agent.tools import AgentTools
from scentiq_api.auth import AuthenticatedUser, CurrentUserDependency
from scentiq_api.config import Settings
from scentiq_api.logging import format_runtime_event
from scentiq_api.schemas.agent import (
    AgentChatRequest,
    AgentStarter,
    AgentStreamEvent,
    AgentThreadDetail,
    AgentThreadRenameRequest,
    AgentThreadSummary,
)
from scentiq_api.services.agent import AgentService
from scentiq_api.services.agent_starters import starters
from scentiq_api.services.agent_threads import AgentThreadService, Exchange, FinalStatus

logger = logging.getLogger("scentiq_api.diagnostic")


class BoundedAgentRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handler = super().get_route_handler()

        async def bounded(request: Request) -> Response:
            size = 0

            async def receive() -> Message:
                nonlocal size
                message = await request.receive()
                if message["type"] == "http.request":
                    size += len(message.get("body", b""))
                    if size > 65536:
                        raise HTTPException(status_code=413, detail="Conversation is too long")
                return message

            return await handler(Request(request.scope, receive=receive))

        return bounded


class Recording:
    """Collects an answer as it streams, then saves it, however the stream ends."""

    def __init__(self, bind: Any, exchange: Exchange) -> None:
        self.bind = bind
        self.exchange = exchange
        self.text: list[str] = []
        self.cards: list[dict[str, Any]] = []
        self.steps: list[dict[str, Any]] = []
        self.suggestions: list[str] = []
        self.status: FinalStatus = "stopped"
        self.fallback = False
        self.grounded = True

    def add(self, event: dict[str, Any]) -> None:
        kind = event["type"]
        if kind == "text_delta":
            self.text.append(event["delta"])
        elif kind == "card":
            self.cards.append(event["card"])
        elif kind == "tool_started":
            self.steps.append({"tool": event["tool"], "label": event["label"], "detail": None})
        elif kind == "tool_finished" and self.steps:
            self.steps[-1]["detail"] = event.get("detail")
        elif kind == "suggestions":
            self.suggestions = event["items"]
        elif kind == "fallback":
            self.fallback = True
        elif kind == "done":
            self.grounded = event.get("grounded", True)
            self.status = "fallback" if self.fallback else "complete"

    def save(self) -> None:
        try:
            with Session(bind=self.bind) as session:
                AgentThreadService(session).finish(
                    self.exchange.message_id,
                    content="".join(self.text).strip(),
                    cards=self.cards,
                    steps=self.steps,
                    suggestions=self.suggestions,
                    status=self.status,
                    grounded=self.grounded,
                )
                session.commit()
        except SQLAlchemyError as exc:
            # The member already has the answer on screen; losing the copy must not break it.
            fields = {"error": type(exc).__name__}
            logger.warning(
                format_runtime_event("agent_save_failed", "WARNING", **fields), extra=fields
            )


def build_provider(settings: Settings) -> AzureResponsesProvider | None:
    if (
        not settings.agent_enabled
        or not settings.azure_openai_endpoint
        or not settings.azure_openai_deployment
    ):
        return None
    local_key = settings.azure_openai_api_key
    return AzureResponsesProvider(
        settings.azure_openai_endpoint,
        settings.azure_openai_deployment,
        api_key=local_key.get_secret_value()
        if local_key and not settings.azure_client_id and settings.environment != "production"
        else None,
        client_id=settings.azure_client_id,
        reasoning_effort=settings.agent_reasoning_effort,
    )


def create_agent_router(
    get_session: object,
    current_user: CurrentUserDependency,
    settings: Settings,
    refresh_context: Callable[[Session, UUID], None] | None = None,
) -> APIRouter:
    router = APIRouter(prefix="/agent", tags=["agent"], route_class=BoundedAgentRoute)

    @router.post(
        "/chat",
        responses={
            200: {
                "description": (
                    "NDJSON events: thread, status, tool_started, tool_finished, "
                    "text_delta, card, suggestions, fallback, done"
                ),
                "content": {"application/x-ndjson": {"schema": {"type": "string"}}},
            }
        },
    )
    async def chat(
        payload: AgentChatRequest,
        request: Request,
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> StreamingResponse:
        # The question is saved, or refused, before any inference is paid for.
        exchange: Exchange | None = None
        if payload.save:
            exchange = AgentThreadService(session).begin(
                user.user_id,
                payload.message,
                thread_id=payload.thread_id,
                replace_message_id=payload.replace_message_id,
            )
            session.commit()
        recording = Recording(session.get_bind(), exchange) if exchange else None
        provider = build_provider(settings) if settings.ai_ranking_advisor_enabled else None
        budgeted = BudgetedProvider(provider, session.get_bind(), settings) if provider else None
        service = AgentService(
            AgentTools(session, user.user_id, refresh_context),
            budgeted,
            timeout_seconds=settings.agent_timeout_seconds,
            max_tool_calls=settings.agent_max_tool_calls,
            max_iterations=settings.agent_max_turns,
            prompt_version=settings.agent_prompt_version,
        )

        def line(event: dict[str, Any]) -> str:
            validated = AgentStreamEvent.model_validate(event)
            return (
                json.dumps(validated.model_dump(mode="json", exclude_none=True), ensure_ascii=False)
                + "\n"
            )

        async def events() -> AsyncIterator[str]:
            try:
                if exchange is not None:
                    yield line(
                        {
                            "type": "thread",
                            "thread": exchange.thread,
                            "user_message_id": exchange.user_message_id,
                            "message_id": exchange.message_id,
                        }
                    )
                history = exchange.history if exchange else None
                async with aclosing(service.chat(payload, history)) as answer:
                    async for event in answer:
                        if await request.is_disconnected():
                            break
                        if recording is not None:
                            recording.add(event)
                        elif event["type"] == "suggestions":
                            # Clients that keep their own history predate this event.
                            continue
                        yield line(event)
            finally:
                if recording is not None:
                    recording.save()

        return StreamingResponse(
            events(),
            media_type="application/x-ndjson",
            headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
        )

    @router.get("/starters", response_model=list[AgentStarter])
    def list_starters(
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> list[AgentStarter]:
        """Opening questions drawn from the member's shelf, weather and week."""
        return starters(session, user.user_id)

    @router.get("/threads", response_model=list[AgentThreadSummary])
    def list_threads(
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> list[AgentThreadSummary]:
        return AgentThreadService(session).threads(user.user_id)

    @router.delete("/threads", status_code=204)
    def delete_threads(
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> Response:
        AgentThreadService(session).delete_all(user.user_id)
        session.commit()
        return Response(status_code=204)

    @router.get("/threads/{thread_id}", response_model=AgentThreadDetail)
    def get_thread(
        thread_id: UUID,
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> AgentThreadDetail:
        return AgentThreadService(session).get(user.user_id, thread_id)

    @router.patch("/threads/{thread_id}", response_model=AgentThreadSummary)
    def rename_thread(
        thread_id: UUID,
        payload: AgentThreadRenameRequest,
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> AgentThreadSummary:
        renamed = AgentThreadService(session).rename(user.user_id, thread_id, payload.title)
        session.commit()
        return renamed

    @router.delete("/threads/{thread_id}", status_code=204)
    def delete_thread(
        thread_id: UUID,
        session: Annotated[Session, Depends(get_session)],
        user: Annotated[AuthenticatedUser, Depends(current_user)],
    ) -> Response:
        AgentThreadService(session).delete(user.user_id, thread_id)
        session.commit()
        return Response(status_code=204)

    return router
