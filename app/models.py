from datetime import date, datetime

from sqlalchemy import Column, ForeignKey, Table
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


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

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(unique=True)
    description: Mapped[str | None]

    tasks: Mapped[list[Task]] = relationship(
        secondary=task_tags, back_populates="tags"
    )


class PomodoroLog(Base):
    __tablename__ = "pomodoro_logs"

    id: Mapped[int] = mapped_column(primary_key=True)
    started_at: Mapped[datetime]
    duration_minutes: Mapped[int]
    focus_on: Mapped[str | None]
    task_id: Mapped[int | None] = mapped_column(
        ForeignKey("tasks.id", ondelete="SET NULL")
    )
