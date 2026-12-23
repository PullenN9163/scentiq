"""The shape of a modeled bottle. No longer read; dropped once no running release uses it."""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, CheckConstraint, DateTime, Float, String, func
from sqlalchemy.orm import Mapped, mapped_column

from scentiq_api.models.base import Base


class FragranceBottle(Base):
    __tablename__ = "fragrance_bottles"
    __table_args__ = (
        CheckConstraint(
            "confidence IN ('measured', 'estimated', 'generated')", name="confidence_value"
        ),
        CheckConstraint("width_mm > 0 AND height_mm > 0 AND depth_mm > 0", name="size_positive"),
    )

    # Ends in a digest of the design, so a changed bottle gets a new code and pictures can be
    # cached for good.
    code: Mapped[str] = mapped_column(String(90), primary_key=True)
    name: Mapped[str] = mapped_column(String(255))
    # Glass, liquid, cap and label art in millimetres; see apps/web/features/bottle/spec.ts.
    spec: Mapped[dict[str, Any]] = mapped_column(JSON)
    width_mm: Mapped[float] = mapped_column(Float)
    height_mm: Mapped[float] = mapped_column(Float)
    depth_mm: Mapped[float] = mapped_column(Float)
    confidence: Mapped[str] = mapped_column(String(10))
    source_urls: Mapped[list[str]] = mapped_column(JSON, default=list)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
