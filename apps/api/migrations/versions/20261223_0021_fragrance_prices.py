"""What shops ask for each fragrance, when that was checked, and what checking has cost."""

import sqlalchemy as sa
from alembic import op

revision = "20261223_0021"
down_revision = "20261223_0020"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "fragrance_offers",
        sa.Column(
            "fragrance_id",
            sa.Uuid(),
            sa.ForeignKey("fragrances.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("shop", sa.String(120), primary_key=True),
        sa.Column("size_ml", sa.Numeric(7, 2), primary_key=True),
        sa.Column("price", sa.Numeric(10, 2), nullable=False),
        sa.Column("url", sa.Text(), nullable=True),
        sa.Column("seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("price > 0", name="price_positive"),
        sa.CheckConstraint("size_ml > 0", name="size_positive"),
    )
    op.create_index("ix_fragrance_offers_seen_at", "fragrance_offers", ["seen_at"])
    op.create_table(
        "fragrance_price_checks",
        sa.Column(
            "fragrance_id",
            sa.Uuid(),
            sa.ForeignKey("fragrances.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("checked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("task_id", sa.String(64), nullable=True),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("wanted_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index(
        "ix_fragrance_price_checks_checked_at", "fragrance_price_checks", ["checked_at"]
    )
    op.create_index(
        "ix_fragrance_price_checks_task_id", "fragrance_price_checks", ["task_id"], unique=True
    )
    op.create_table(
        "price_spend_months",
        sa.Column("month", sa.String(7), primary_key=True),
        sa.Column("charged_microusd", sa.Integer(), nullable=False),
        sa.CheckConstraint("charged_microusd >= 0", name="charged_nonnegative"),
    )
    # The cheapest offer, copied here so a page of cards needs no second query.
    op.add_column("fragrances", sa.Column("price_from", sa.Numeric(10, 2), nullable=True))
    op.add_column("fragrances", sa.Column("price_from_shop", sa.String(120), nullable=True))


def downgrade() -> None:
    op.drop_column("fragrances", "price_from_shop")
    op.drop_column("fragrances", "price_from")
    op.drop_table("price_spend_months")
    op.drop_table("fragrance_price_checks")
    op.drop_table("fragrance_offers")
