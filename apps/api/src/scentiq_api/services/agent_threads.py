"""Saved Scentinel chats: listing, editing, deleting and recording each exchange."""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal
from uuid import UUID, uuid4

from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from scentiq_api.errors import conflict, not_found
from scentiq_api.models.agent_threads import AgentMessage, AgentThread
from scentiq_api.schemas.agent import (
    AgentMessageResponse,
    AgentThreadDetail,
    AgentThreadSummary,
)
from scentiq_api.services.fragrances import bring_up_to_date

MAX_THREADS_LISTED = 200
MAX_MESSAGES = 200
HISTORY_TURNS = 8
HISTORY_TURN_CHARS = 2000
HISTORY_CHARS = 10000
# An answer still "pending" after this lost its server, so it is shown as stopped.
PENDING_GRACE = timedelta(minutes=3)

FinalStatus = Literal["complete", "stopped", "fallback"]


@dataclass(frozen=True)
class Exchange:
    """One question and the empty answer waiting to be filled in."""

    thread: AgentThreadSummary
    user_message_id: UUID
    message_id: UUID
    history: list[dict[str, Any]]


def thread_title(message: str) -> str:
    """The first question, cut at a word, as the chat's name."""
    text = " ".join(message.split())
    if len(text) <= 60:
        return text
    return text[:60].rsplit(" ", 1)[0].rstrip(",.;:") + "…"


def shown_names(cards: list[dict[str, Any]]) -> list[str]:
    """Fragrances an answer's cards showed, so "the second one" still means something."""
    names: list[str] = []

    def walk(value: Any) -> None:
        if len(names) >= 12:
            return
        if isinstance(value, dict):
            name, brand = value.get("name"), value.get("brand")
            if isinstance(name, str) and isinstance(brand, dict):
                full = f"{name} by {brand.get('name')}"
                if full not in names:
                    names.append(full)
                return
            for item in value.values():
                walk(item)
        elif isinstance(value, list):
            for item in value:
                walk(item)

    walk([card.get("data") for card in cards])
    return names


class AgentThreadService:
    def __init__(self, session: Session) -> None:
        self.session = session

    def _owned(self, user_id: UUID, thread_id: UUID, *, lock: bool = False) -> AgentThread:
        statement = select(AgentThread).where(
            AgentThread.id == thread_id, AgentThread.user_id == user_id
        )
        thread = self.session.scalar(statement.with_for_update() if lock else statement)
        if thread is None:
            raise not_found("Chat not found")
        return thread

    def _messages(self, thread_id: UUID) -> list[AgentMessage]:
        return list(
            self.session.scalars(
                select(AgentMessage)
                .where(AgentMessage.thread_id == thread_id)
                .order_by(AgentMessage.position)
            )
        )

    def threads(self, user_id: UUID) -> list[AgentThreadSummary]:
        rows = self.session.scalars(
            select(AgentThread)
            .where(AgentThread.user_id == user_id)
            .order_by(AgentThread.updated_at.desc(), AgentThread.id)
            .limit(MAX_THREADS_LISTED)
        )
        return [AgentThreadSummary.model_validate(row) for row in rows]

    def get(self, user_id: UUID, thread_id: UUID) -> AgentThreadDetail:
        thread = self._owned(user_id, thread_id)
        messages = [AgentMessageResponse.model_validate(row) for row in self._messages(thread_id)]
        bring_up_to_date(self.session, [card.data for row in messages for card in row.cards])
        cutoff = datetime.now(UTC) - PENDING_GRACE
        for message in messages:
            created = message.created_at
            created = created if created.tzinfo else created.replace(tzinfo=UTC)
            if message.status == "pending" and created < cutoff:
                message.status = "stopped"
        summary = AgentThreadSummary.model_validate(thread)
        return AgentThreadDetail(**summary.model_dump(), messages=messages)

    def rename(self, user_id: UUID, thread_id: UUID, title: str) -> AgentThreadSummary:
        thread = self._owned(user_id, thread_id)
        thread.title = title
        self.session.flush()
        return AgentThreadSummary.model_validate(thread)

    def delete(self, user_id: UUID, thread_id: UUID) -> None:
        self._owned(user_id, thread_id)
        self._remove(AgentThread.id == thread_id)

    def delete_all(self, user_id: UUID) -> None:
        self._remove(AgentThread.user_id == user_id)

    def _remove(self, condition: Any) -> None:
        self.session.execute(delete(AgentThread).where(condition))

    def begin(
        self,
        user_id: UUID,
        message: str,
        *,
        thread_id: UUID | None = None,
        replace_message_id: UUID | None = None,
    ) -> Exchange:
        """Save the question and hold a place for its answer. The caller commits."""
        now = datetime.now(UTC)
        if thread_id is None:
            thread = AgentThread(id=uuid4(), user_id=user_id, title=thread_title(message))
            self.session.add(thread)
            self.session.flush()
            earlier: list[AgentMessage] = []
        else:
            thread = self._owned(user_id, thread_id, lock=True)
            earlier = self._messages(thread_id)
        if replace_message_id is not None:
            target = next(
                (row for row in earlier if row.id == replace_message_id and row.role == "user"),
                None,
            )
            if target is None:
                raise not_found("Message not found")
            self.session.execute(
                delete(AgentMessage).where(
                    AgentMessage.thread_id == thread.id,
                    AgentMessage.position >= target.position,
                )
            )
            earlier = [row for row in earlier if row.position < target.position]
            if not earlier:
                thread.title = thread_title(message)
        if len(earlier) + 2 > MAX_MESSAGES:
            raise conflict("chat_full", "This chat is full. Start a new one to continue.")
        position = earlier[-1].position + 1 if earlier else 0
        question = AgentMessage(
            id=uuid4(), thread_id=thread.id, position=position, role="user", content=message
        )
        answer = AgentMessage(
            id=uuid4(),
            thread_id=thread.id,
            position=position + 1,
            role="assistant",
            status="pending",
        )
        thread.updated_at = now
        self.session.add_all([question, answer])
        try:
            self.session.flush()
        except IntegrityError:
            self.session.rollback()
            raise conflict("chat_busy", "This chat is already being answered.") from None
        return Exchange(
            AgentThreadSummary.model_validate(thread),
            question.id,
            answer.id,
            self._history(earlier),
        )

    @staticmethod
    def _history(messages: list[AgentMessage]) -> list[dict[str, Any]]:
        turns: list[dict[str, Any]] = []
        for row in messages[-HISTORY_TURNS:]:
            content = row.content[:HISTORY_TURN_CHARS]
            if row.role == "assistant":
                names = shown_names(row.cards)
                if names:
                    content += "\n[Shown to the member, in order: " + "; ".join(names) + "]"
            if content.strip():
                turns.append({"role": row.role, "content": content})
        while turns and sum(len(turn["content"]) for turn in turns) > HISTORY_CHARS:
            turns.pop(0)
        return turns

    def finish(
        self,
        message_id: UUID,
        *,
        content: str,
        cards: list[dict[str, Any]],
        steps: list[dict[str, Any]],
        suggestions: list[str],
        status: FinalStatus,
        grounded: bool,
    ) -> None:
        """Fill in the answer. A chat deleted meanwhile stays deleted."""
        self.session.execute(
            update(AgentMessage)
            .where(AgentMessage.id == message_id)
            .values(
                content=content,
                cards=cards,
                steps=steps,
                suggestions=suggestions,
                status=status,
                grounded=grounded,
            )
        )
