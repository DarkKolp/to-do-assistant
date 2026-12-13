"""add routines, habit counts and the optional time of a task

Revision ID: b7d2e9a41c05
Revises: a1c4e7b20d93
Create Date: 2026-12-13

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "b7d2e9a41c05"
down_revision: Union[str, Sequence[str], None] = "a1c4e7b20d93"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "routines",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("space_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("period", sa.String(), nullable=False),
        sa.Column("target", sa.Integer(), nullable=True),
        sa.Column("unit", sa.String(), nullable=True),
        sa.Column("step", sa.Integer(), nullable=False),
        sa.CheckConstraint("period in ('day', 'week')", name="ck_routines_period"),
        sa.CheckConstraint("target is null or target > 0", name="ck_routines_target"),
        sa.CheckConstraint("step > 0", name="ck_routines_step"),
        sa.ForeignKeyConstraint(["space_id"], ["spaces.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_routines_space_id"), "routines", ["space_id"])
    op.create_table(
        "routine_counts",
        sa.Column("routine_id", sa.Integer(), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("count", sa.Integer(), nullable=False),
        sa.CheckConstraint("count >= 0", name="ck_routine_counts_count"),
        sa.ForeignKeyConstraint(["routine_id"], ["routines.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("routine_id", "day"),
    )
    # As duas colunas novas são opcionais: as tarefas que já existem ficam sem hora e sem rotina.
    op.add_column("tasks", sa.Column("time", sa.Time(), nullable=True))
    op.add_column("tasks", sa.Column("routine_id", sa.Integer(), nullable=True))
    op.create_index(op.f("ix_tasks_routine_id"), "tasks", ["routine_id"])
    op.create_foreign_key(
        "tasks_routine_id_fkey", "tasks", "routines", ["routine_id"], ["id"], ondelete="CASCADE"
    )


def downgrade() -> None:
    """Downgrade schema. Apaga as tarefas das rotinas (deixavam de fazer sentido)."""
    op.execute("delete from tasks where routine_id is not null")
    op.drop_constraint("tasks_routine_id_fkey", "tasks", type_="foreignkey")
    op.drop_index(op.f("ix_tasks_routine_id"), table_name="tasks")
    op.drop_column("tasks", "routine_id")
    op.drop_column("tasks", "time")
    op.drop_table("routine_counts")
    op.drop_index(op.f("ix_routines_space_id"), table_name="routines")
    op.drop_table("routines")
