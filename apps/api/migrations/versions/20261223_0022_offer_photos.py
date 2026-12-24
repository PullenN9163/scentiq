"""The photo each shop shows with its offer, and when a lowest price was seen."""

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
    # A lowest price without a date is taken for an old one and hidden.
    op.execute(
        """
        UPDATE fragrances SET price_seen_at = (
            SELECT max(seen_at) FROM fragrance_offers
            WHERE fragrance_offers.fragrance_id = fragrances.id
        )
        WHERE price_from IS NOT NULL
        """
    )


def downgrade() -> None:
    op.drop_column("fragrances", "price_seen_at")
    op.drop_column("fragrance_offers", "image_url")
