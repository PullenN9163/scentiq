"""Cut-out bottle pictures: where each one stands, and the ones ScentIQ stores itself."""

import sqlalchemy as sa
from alembic import op

revision = "20261223_0020"
down_revision = "20261223_0019"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("fragrances", sa.Column("cutout_code", sa.String(90), nullable=True))
    op.add_column("fragrances", sa.Column("cutout_foot", sa.Float(), nullable=True))
    op.create_check_constraint(
        "cutout_foot_range",
        "fragrances",
        "cutout_foot IS NULL OR (cutout_foot > 0 AND cutout_foot <= 1)",
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_fragrances_cutout_foot_range"), "fragrances", type_="check")
    op.drop_column("fragrances", "cutout_foot")
    op.drop_column("fragrances", "cutout_code")
