"""Real bottle shapes, and which fragrance is sold in which."""

import sqlalchemy as sa
from alembic import op

revision = "20261223_0019"
down_revision = "20261222_0018"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "fragrance_bottles",
        sa.Column("code", sa.String(90), primary_key=True),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("spec", sa.JSON(), nullable=False),
        sa.Column("width_mm", sa.Float(), nullable=False),
        sa.Column("height_mm", sa.Float(), nullable=False),
        sa.Column("depth_mm", sa.Float(), nullable=False),
        sa.Column("confidence", sa.String(10), nullable=False),
        sa.Column("source_urls", sa.JSON(), nullable=False),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "confidence IN ('measured', 'estimated', 'generated')", name="confidence_value"
        ),
        sa.CheckConstraint("width_mm > 0 AND height_mm > 0 AND depth_mm > 0", name="size_positive"),
    )
    op.add_column("fragrances", sa.Column("bottle_code", sa.String(90), nullable=True))
    op.create_foreign_key(
        "fk_fragrances_bottle_code_fragrance_bottles",
        "fragrances",
        "fragrance_bottles",
        ["bottle_code"],
        ["code"],
        ondelete="SET NULL",
    )
    # Only a few hundred of the catalog's rows have one.
    op.create_index(
        "ix_fragrances_bottle_code",
        "fragrances",
        ["bottle_code"],
        postgresql_where=sa.text("bottle_code IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("ix_fragrances_bottle_code", table_name="fragrances")
    op.drop_constraint(
        "fk_fragrances_bottle_code_fragrance_bottles", "fragrances", type_="foreignkey"
    )
    op.drop_column("fragrances", "bottle_code")
    op.drop_table("fragrance_bottles")
