import uuid
from datetime import date, time, datetime

from sqlalchemy import CheckConstraint, Column, ForeignKey, Table, UniqueConstraint, DateTime, func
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
    # Hora opcional (ex.: skincare às 22:00). Não há grelha de horas: serve para ordenar e lembrar.
    time: Mapped[time | None]
    done: Mapped[bool] = mapped_column(default=False)
    # Tarefas criadas juntas por "repetir" partilham o mesmo series_id (None = tarefa avulsa).
    series_id: Mapped[str | None] = mapped_column(index=True)
    # Se não for None, a tarefa é um passo desta rotina (e sai das listas de tarefas normais).
    routine_id: Mapped[int | None] = mapped_column(
        ForeignKey("routines.id", ondelete="CASCADE"), index=True
    )

    tags: Mapped[list["Tag"]] = relationship(
        secondary=task_tags, back_populates="tasks"
    )


class Routine(Base):
    """Uma rotina: ou um conjunto de tarefas (os passos), ou um hábito com contagem.

    - Rotina de tarefas: `target` é None; os passos são tarefas com `routine_id`.
      Fica completa quando todas as tarefas dela no período (dia ou semana) estão feitas.
    - Hábito: `target` tem a meta do dia (8 copos); a contagem de cada dia fica em
      `routine_counts`. Um hábito conta sempre por dia e não tem tarefas.
    """

    __tablename__ = "routines"
    __table_args__ = (
        CheckConstraint("period in ('day', 'week')", name="ck_routines_period"),
        CheckConstraint("target is null or target > 0", name="ck_routines_target"),
        CheckConstraint("step > 0", name="ck_routines_step"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    space_id: Mapped[int] = mapped_column(
        ForeignKey("spaces.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str]
    period: Mapped[str] = mapped_column(default="day")  # "day" ou "week" (semana de segunda a domingo)
    target: Mapped[int | None]  # meta diária de um hábito (None = rotina de tarefas)
    unit: Mapped[str | None]  # "copos", "páginas"… só para mostrar
    step: Mapped[int] = mapped_column(default=1)  # quanto soma cada toque no "+"


class RoutineCount(Base):
    """Uma linha = "neste dia, este hábito vai em N"."""

    __tablename__ = "routine_counts"
    __table_args__ = (CheckConstraint("count >= 0", name="ck_routine_counts_count"),)

    routine_id: Mapped[int] = mapped_column(
        ForeignKey("routines.id", ondelete="CASCADE"), primary_key=True
    )
    day: Mapped[date] = mapped_column(primary_key=True)
    count: Mapped[int] = mapped_column(default=0)


# ---------- Casa: compras, receitas e ementa ----------


class ShoppingItem(Base):
    __tablename__ = "shopping_items"

    id: Mapped[int] = mapped_column(primary_key=True)
    space_id: Mapped[int] = mapped_column(
        ForeignKey("spaces.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str]
    quantity: Mapped[str | None]  # texto livre ("2 l", "12"): as quantidades não se somam
    bought: Mapped[bool] = mapped_column(default=False)


class Recipe(Base):
    __tablename__ = "recipes"

    id: Mapped[int] = mapped_column(primary_key=True)
    space_id: Mapped[int] = mapped_column(
        ForeignKey("spaces.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str]
    instructions: Mapped[str | None]

    ingredients: Mapped[list["RecipeIngredient"]] = relationship(
        cascade="all, delete-orphan", order_by="RecipeIngredient.id"
    )


class RecipeIngredient(Base):
    __tablename__ = "recipe_ingredients"

    id: Mapped[int] = mapped_column(primary_key=True)
    recipe_id: Mapped[int] = mapped_column(
        ForeignKey("recipes.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str]
    quantity: Mapped[str | None]


class MealPlanEntry(Base):
    """Uma refeição da ementa: uma receita OU um prato escrito à mão."""

    __tablename__ = "meal_plan_entries"
    __table_args__ = (
        # Uma só refeição por espaço, dia e tipo: escolher outra substitui a anterior.
        UniqueConstraint("space_id", "day", "meal", name="uq_meal_plan_slot"),
        CheckConstraint("meal in ('lunch', 'dinner')", name="ck_meal_plan_meal"),
        CheckConstraint(
            "(recipe_id is null) <> (text is null)", name="ck_meal_plan_recipe_or_text"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    space_id: Mapped[int] = mapped_column(
        ForeignKey("spaces.id", ondelete="CASCADE"), index=True
    )
    day: Mapped[date]
    meal: Mapped[str]  # "lunch" ou "dinner"
    # Apagar a receita apaga as refeições que a usavam.
    recipe_id: Mapped[int | None] = mapped_column(
        ForeignKey("recipes.id", ondelete="CASCADE")
    )
    text: Mapped[str | None]

    recipe: Mapped[Recipe | None] = relationship()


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

class Memory(Base):
    __tablename__="memories"
    
    id: Mapped[int] = mapped_column(primary_key=True)
    space_id: Mapped[int] = mapped_column(
        ForeignKey("spaces.id", ondelete="CASCADE"), index=True
    )
    text: Mapped[str]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())