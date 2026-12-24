"""The photo each shop shows with its offer."""

import sqlalchemy as sa
from alembic import op

revision = "20261223_0022"
down_revision = "20261223_0021"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("fragrance_offers", sa.Column("image_url", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("fragrance_offers", "image_url")
