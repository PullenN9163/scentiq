from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Integer, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from scentiq_api.models.base import Base

# Too old to call a current price, whatever became of the shop. Checked when prices are read, so
# they also expire while nobody is collecting new ones.
OFFER_LIFETIME = timedelta(days=180)


def is_current(seen_at: datetime | None) -> bool:
    if seen_at is None:
        return False
    return seen_at.replace(tzinfo=seen_at.tzinfo or UTC) >= datetime.now(UTC) - OFFER_LIFETIME


class FragranceOffer(Base):
    """What one shop asked for one bottle size, in US dollars, when it was last seen."""

    __tablename__ = "fragrance_offers"
    __table_args__ = (
        CheckConstraint("price > 0", name="price_positive"),
        CheckConstraint("size_ml > 0", name="size_positive"),
        Index("ix_fragrance_offers_seen_at", "seen_at"),
    )

    fragrance_id: Mapped[UUID] = mapped_column(
        ForeignKey("fragrances.id", ondelete="CASCADE"), primary_key=True
    )
    shop: Mapped[str] = mapped_column(String(120), primary_key=True)
    size_ml: Mapped[Decimal] = mapped_column(Numeric(7, 2), primary_key=True)
    price: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    url: Mapped[str | None] = mapped_column(Text)
    # The shop's own photo. Never shown as it is; scripts/cutouts makes bottle pictures from these.
    image_url: Mapped[str | None] = mapped_column(Text)
    seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class FragrancePriceCheck(Base):
    """When a shared fragrance's prices were last looked for, and the search still running."""

    __tablename__ = "fragrance_price_checks"
    __table_args__ = (
        Index("ix_fragrance_price_checks_tried_at", "tried_at"),
        Index("ix_fragrance_price_checks_task_id", "task_id", unique=True),
    )

    fragrance_id: Mapped[UUID] = mapped_column(
        ForeignKey("fragrances.id", ondelete="CASCADE"), primary_key=True
    )
    # When a search last gave an answer, which is what members are told.
    checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # When one last ended either way, which decides whose turn it is.
    tried_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    task_id: Mapped[str | None] = mapped_column(String(64))
    requested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Set when a member opens a fragrance whose prices are old, never who opened it.
    wanted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PriceSpendMonth(Base):
    """What price searches have cost, in integer millionths of a US dollar."""

    __tablename__ = "price_spend_months"
    __table_args__ = (CheckConstraint("charged_microusd >= 0", name="charged_nonnegative"),)

    month: Mapped[str] = mapped_column(String(7), primary_key=True)
    charged_microusd: Mapped[int] = mapped_column(Integer, default=0)
