"""add platform preferences and price alerts

Revision ID: e7b8c9d0f1a2
Revises: d4e5f6a7b8c9
Create Date: 2026-12-26 19:30:00.000000

Additive migration only: creates tables for persisted UI preferences and
user-configured price alerts. It does not modify or delete existing rows.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "e7b8c9d0f1a2"
down_revision: Union[str, None] = "d4e5f6a7b8c9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "app_preferences",
        sa.Column("scope", sa.String(length=64), primary_key=True),
        sa.Column("payload", sa.JSON(), nullable=False, server_default=sa.text("'{}'")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
    )

    op.create_table(
        "price_alerts",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("product_id", sa.Integer(), sa.ForeignKey("products.id", ondelete="CASCADE"), nullable=False),
        sa.Column("threshold_pct", sa.Numeric(8, 2), nullable=False),
        sa.Column("direction", sa.String(length=16), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.CheckConstraint("threshold_pct > 0", name="ck_price_alert_threshold_positive"),
        sa.CheckConstraint("direction IN ('up','down','both')", name="ck_price_alert_direction"),
    )
    op.create_index("ix_price_alerts_product_enabled", "price_alerts", ["product_id", "enabled"])


def downgrade() -> None:
    op.drop_index("ix_price_alerts_product_enabled", table_name="price_alerts")
    op.drop_table("price_alerts")
    op.drop_table("app_preferences")
