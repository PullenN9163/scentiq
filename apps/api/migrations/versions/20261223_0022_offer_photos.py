"""Shop photos, the size and date of a lowest price, and when a search was last tried."""

import sqlalchemy as sa
from alembic import op

revision = "20261223_0022"
down_revision = "20261223_0021"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("fragrance_offers", sa.Column("image_url", sa.Text(), nullable=True))
    op.add_column(
        "fragrances", sa.Column("price_seen_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column("fragrances", sa.Column("price_from_ml", sa.Numeric(7, 2), nullable=True))
    # A lowest price without a date is taken for an old one and hidden.
    op.execute(
        """
        UPDATE fragrances SET
            price_seen_at = (
                SELECT max(seen_at) FROM fragrance_offers
                WHERE fragrance_offers.fragrance_id = fragrances.id
            ),
            price_from_ml = (
                SELECT max(size_ml) FROM fragrance_offers
                WHERE fragrance_offers.fragrance_id = fragrances.id
                AND fragrance_offers.price = fragrances.price_from
                AND fragrance_offers.shop = fragrances.price_from_shop
            )
        WHERE price_from IS NOT NULL
        """
    )
    op.add_column(
        "fragrance_price_checks", sa.Column("tried_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.execute("UPDATE fragrance_price_checks SET tried_at = checked_at")
    op.drop_index("ix_fragrance_price_checks_checked_at", "fragrance_price_checks")
    op.create_index("ix_fragrance_price_checks_tried_at", "fragrance_price_checks", ["tried_at"])


def downgrade() -> None:
    op.drop_index("ix_fragrance_price_checks_tried_at", "fragrance_price_checks")
    op.create_index(
        "ix_fragrance_price_checks_checked_at", "fragrance_price_checks", ["checked_at"]
    )
    op.drop_column("fragrance_price_checks", "tried_at")
    op.drop_column("fragrances", "price_from_ml")
    op.drop_column("fragrances", "price_seen_at")
    op.drop_column("fragrance_offers", "image_url")
