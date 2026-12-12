import uuid
from datetime import date

from sqlalchemy import Column, ForeignKey, Table, UniqueConstraint
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"

    # É o UUID do utilizador no Supabase (sem chave estrangeira para lá).
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    email: Mapped[str | None]


class Space(Base):
    __tablename__ = "spaces"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str]
    kind: Mapped[str]  # "personal" (de uma pessoa) ou "shared" (a Casa)


class SpaceMember(Base):
    """Uma linha = "esta pessoa vê este espaço"."""

    __tablename__ = "space_members"

    space_id: Mapped[int] = mapped_column(
        ForeignKey("spaces.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )


# Tabela de ligação: uma linha = "esta tarefa tem esta tag".
task_tags = Table(
    "task_tags",
    Base.metadata,
    Column("task_id", ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True),
    Column("tag_id", ForeignKey("tags.id", ondelete="CASCADE"), primary_key=True),
)


class Task(Base):
    __tablename__ = "tasks"

    id: Mapped[int] = mapped_column(primary_key=True)
    space_id: Mapped[int] = mapped_column(
        ForeignKey("spaces.id", ondelete="CASCADE"), index=True
    )
    title: Mapped[str]
    day: Mapped[date]
    done: Mapped[bool] = mapped_column(default=False)
    # Tarefas criadas juntas por "repetir" partilham o mesmo series_id (None = tarefa avulsa).
    series_id: Mapped[str | None] = mapped_column(index=True)

    tags: Mapped[list["Tag"]] = relationship(
        secondary=task_tags, back_populates="tasks"
    )


class Tag(Base):
    __tablename__ = "tags"
    # O nome só é único dentro de um espaço: cada um tem as suas tags.
    __table_args__ = (
        UniqueConstraint("space_id", "name", name="uq_tags_space_id_name"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    space_id: Mapped[int] = mapped_column(ForeignKey("spaces.id", ondelete="CASCADE"))
    name: Mapped[str]
    description: Mapped[str | None]

    tasks: Mapped[list[Task]] = relationship(
        secondary=task_tags, back_populates="tags"
    )
