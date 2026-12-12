"""add users and spaces, drop pomodoro_logs and the routine tag

Revision ID: a1c4e7b20d93
Revises: 608572d80ff6
Create Date: 2026-12-12

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "a1c4e7b20d93"
down_revision: Union[str, Sequence[str], None] = "608572d80ff6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.drop_table("pomodoro_logs")
    op.execute("delete from tags where name = 'rotina'")

    op.create_table(
        "users",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("email", sa.String(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "spaces",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("kind", sa.String(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "space_members",
        sa.Column("space_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(["space_id"], ["spaces.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("space_id", "user_id"),
    )

    # Primeiro a coluna entra vazia, depois é preenchida, só no fim fica obrigatória.
    for table in ("tasks", "tags"):
        op.add_column(table, sa.Column("space_id", sa.Integer(), nullable=True))

    # Se já há dados, vão para um "Pessoal" sem dono (ver services.ensure_user).
    op.execute(
        """
        insert into spaces (name, kind)
        select 'Pessoal', 'personal'
        where exists (select 1 from tasks) or exists (select 1 from tags)
        """
    )
    for table in ("tasks", "tags"):
        op.execute(f"update {table} set space_id = (select min(id) from spaces)")
        op.alter_column(table, "space_id", nullable=False)
        op.create_foreign_key(
            f"{table}_space_id_fkey",
            table,
            "spaces",
            ["space_id"],
            ["id"],
            ondelete="CASCADE",
        )

    op.create_index(op.f("ix_tasks_space_id"), "tasks", ["space_id"])
    op.drop_constraint("tags_name_key", "tags", type_="unique")
    op.create_unique_constraint("uq_tags_space_id_name", "tags", ["space_id", "name"])


def downgrade() -> None:
    """Downgrade schema. Falha se dois espaços tiverem tags com o mesmo nome."""
    op.drop_constraint("uq_tags_space_id_name", "tags", type_="unique")
    op.create_unique_constraint("tags_name_key", "tags", ["name"])
    op.drop_index(op.f("ix_tasks_space_id"), table_name="tasks")
    for table in ("tasks", "tags"):
        op.drop_column(table, "space_id")
    op.drop_table("space_members")
    op.drop_table("spaces")
    op.drop_table("users")
    op.create_table(
        "pomodoro_logs",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("started_at", sa.DateTime(), nullable=False),
        sa.Column("duration_minutes", sa.Integer(), nullable=False),
        sa.Column("focus_on", sa.String(), nullable=True),
        sa.Column("task_id", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(["task_id"], ["tasks.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
