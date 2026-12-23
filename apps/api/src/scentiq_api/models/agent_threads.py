"""A member's saved chats with Scentinel. Deleting the member deletes them all."""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from scentiq_api.models.base import Base, CreatedAtMixin, UUIDPrimaryKeyMixin


class AgentThread(UUIDPrimaryKeyMixin, CreatedAtMixin, Base):
    __tablename__ = "agent_threads"
    __table_args__ = (Index("ix_agent_threads_user_updated", "user_id", "updated_at"),)

    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    title: Mapped[str] = mapped_column(String(120))
    # The last message, not the last rename: it orders the member's list.
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class AgentMessage(UUIDPrimaryKeyMixin, CreatedAtMixin, Base):
    __tablename__ = "agent_messages"
    __table_args__ = (
        UniqueConstraint("thread_id", "position", name="agent_message_position"),
        CheckConstraint("role IN ('user', 'assistant')", name="role_value"),
        CheckConstraint(
            "status IN ('pending', 'complete', 'stopped', 'fallback')", name="status_value"
        ),
    )

    thread_id: Mapped[UUID] = mapped_column(ForeignKey("agent_threads.id", ondelete="CASCADE"))
    position: Mapped[int]
    role: Mapped[str] = mapped_column(String(10))
    content: Mapped[str] = mapped_column(Text, default="")
    # Results as they were when the answer was given; they are not refreshed later.
    cards: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    steps: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    suggestions: Mapped[list[str]] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(10), default="complete")
    # False when the answer came from general knowledge, without checking any ScentIQ data.
    grounded: Mapped[bool] = mapped_column(Boolean, default=True)
