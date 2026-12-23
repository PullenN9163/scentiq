"""Bounded advisor requests, saved threads and public NDJSON events."""

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class AgentTurn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2000)


class AgentChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: str = Field(min_length=1, max_length=2000)
    # Only for chats that are not saved. A saved thread's history comes from the database.
    history: list[AgentTurn] = Field(default_factory=list, max_length=8)
    save: bool = False
    thread_id: UUID | None = None
    # Ask again from this earlier question: it and everything after it are replaced.
    replace_message_id: UUID | None = None

    @field_validator("message")
    @classmethod
    def nonblank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Enter a question")
        return value

    @model_validator(mode="after")
    def bounded_history(self) -> AgentChatRequest:
        if len(self.message) + sum(len(turn.content) for turn in self.history) > 12000:
            raise ValueError("Conversation is too long")
        if not self.save and (self.thread_id or self.replace_message_id):
            raise ValueError("Only saved chats can be continued")
        if self.save and self.history:
            raise ValueError("Saved chats keep their own history")
        if self.replace_message_id and not self.thread_id:
            raise ValueError("Name the chat to change")
        return self


class AgentCard(BaseModel):
    kind: Literal[
        "recommendation",
        "week",
        "collection",
        "insights",
        "wears",
        "discover",
        "layering",
        "fragrance",
    ]
    data: Any


class AgentStep(BaseModel):
    """One thing Scentinel looked at, for the "what I checked" trail."""

    tool: str
    label: str
    detail: str | None = None


class AgentThreadSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    title: str
    updated_at: datetime


class AgentMessageResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    role: Literal["user", "assistant"]
    content: str
    cards: list[AgentCard]
    steps: list[AgentStep]
    suggestions: list[str]
    status: Literal["pending", "complete", "stopped", "fallback"]
    grounded: bool
    created_at: datetime


class AgentThreadDetail(AgentThreadSummary):
    messages: list[AgentMessageResponse]


class AgentThreadRenameRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=120)

    @field_validator("title")
    @classmethod
    def nonblank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Enter a name")
        return value


class AgentStarter(BaseModel):
    label: str
    question: str


class AgentStreamEvent(BaseModel):
    type: Literal[
        "thread",
        "status",
        "tool_started",
        "tool_finished",
        "text_delta",
        "card",
        "suggestions",
        "fallback",
        "done",
    ]
    label: str | None = None
    tool: str | None = None
    detail: str | None = None
    delta: str | None = None
    card: AgentCard | None = None
    items: list[str] | None = None
    grounded: bool | None = None
    thread: AgentThreadSummary | None = None
    user_message_id: UUID | None = None
    message_id: UUID | None = None
