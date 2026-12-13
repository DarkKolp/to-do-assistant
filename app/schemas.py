import uuid
from datetime import date
from datetime import time as Time  # "Time" porque há campos chamados "time"
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class SpaceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    kind: str


class SpaceCreate(BaseModel):
    """Um espaço partilhado novo (o "Pessoal" é criado sozinho)."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=40)


class MemberAdd(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    email: str = Field(min_length=3, max_length=254)


class MemberOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str | None


class TagCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    space_id: int
    name: str = Field(min_length=1, max_length=40)
    description: str | None = None


class TagOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    description: str | None


class TaskCreate(BaseModel):
    """O que o cliente envia para criar uma tarefa."""

    model_config = ConfigDict(str_strip_whitespace=True)

    space_id: int
    title: str = Field(min_length=1)
    day: date
    time: Time | None = None
    tag_ids: list[int] = []


def _sorted_weekdays(value):
    if value is None:
        return None
    if any(not 0 <= weekday <= 6 for weekday in value):
        raise ValueError("weekdays must be numbers from 0 (Monday) to 6 (Sunday)")
    return sorted(set(value))


class TaskRepeat(TaskCreate):
    """Criar a mesma tarefa em vários dias: de `day` até `until`, nos `weekdays`
    escolhidos (0 = segunda ... 6 = domingo)."""

    weekdays: list[int] = Field(min_length=1)
    until: date

    _weekdays = field_validator("weekdays")(_sorted_weekdays)


class TaskUpdate(BaseModel):
    """Só os campos enviados são alterados. `time: null` apaga a hora."""

    model_config = ConfigDict(str_strip_whitespace=True)

    title: str | None = Field(default=None, min_length=1)
    day: date | None = None
    time: Time | None = None
    done: bool | None = None
    tag_ids: list[int] | None = None


class TaskOut(BaseModel):
    """O que a API devolve de uma tarefa."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    space_id: int
    title: str
    day: date
    time: Time | None
    done: bool
    series_id: str | None
    routine_id: int | None
    tags: list[TagOut]


# ---------- rotinas e hábitos ----------


class RoutineCreate(BaseModel):
    """Sem `target` é uma rotina de tarefas; com `target` é um hábito (conta por dia)."""

    model_config = ConfigDict(str_strip_whitespace=True)

    space_id: int
    name: str = Field(min_length=1, max_length=80)
    period: Literal["day", "week"] = "day"
    target: int | None = Field(default=None, ge=1, le=10_000)
    unit: str | None = Field(default=None, max_length=20)
    step: int = Field(default=1, ge=1, le=10_000)


class RoutineUpdate(BaseModel):
    """Só os campos enviados mudam. `target: null` volta a ser rotina de tarefas."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str | None = Field(default=None, min_length=1, max_length=80)
    target: int | None = Field(default=None, ge=1, le=10_000)
    unit: str | None = Field(default=None, max_length=20)
    step: int | None = Field(default=None, ge=1, le=10_000)


class RoutineStepCreate(BaseModel):
    """Um passo novo: uma tarefa por dia (ou por semana) de `day` até `until`.
    Sem `weekdays`: todos os dias numa rotina diária, o dia de `day` numa semanal."""

    model_config = ConfigDict(str_strip_whitespace=True)

    title: str = Field(min_length=1, max_length=200)
    day: date
    until: date
    time: Time | None = None
    weekdays: list[int] | None = Field(default=None, min_length=1)

    _weekdays = field_validator("weekdays")(_sorted_weekdays)


class CountChange(BaseModel):
    day: date
    delta: int = Field(ge=-10_000, le=10_000)


class CountOut(BaseModel):
    day: date
    count: int


class DayProgressOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    day: date
    done: int
    total: int


class RoutineOut(BaseModel):
    """A rotina com o progresso do dia pedido (ou da semana, se for semanal)."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    space_id: int
    name: str
    period: str
    target: int | None
    unit: str | None
    step: int
    done: int
    total: int
    complete: bool
    tasks: list[TaskOut]
    week: list[DayProgressOut]


class RoutineSaved(BaseModel):
    """A rotina tal como foi guardada (sem progresso)."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    space_id: int
    name: str
    period: str
    target: int | None
    unit: str | None
    step: int


# ---------- Casa: compras, receitas e ementa ----------


class ShoppingItemCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    space_id: int
    name: str = Field(min_length=1, max_length=80)
    quantity: str | None = Field(default=None, max_length=30)


class ShoppingItemUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str | None = Field(default=None, min_length=1, max_length=80)
    quantity: str | None = Field(default=None, max_length=30)
    bought: bool | None = None


class ShoppingItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    space_id: int
    name: str
    quantity: str | None
    bought: bool


class IngredientIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=80)
    quantity: str | None = Field(default=None, max_length=30)


class IngredientOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    name: str
    quantity: str | None


class RecipeSave(BaseModel):
    """Para editar: a receita inteira (os ingredientes enviados substituem os antigos)."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=80)
    instructions: str | None = Field(default=None, max_length=5000)
    ingredients: list[IngredientIn] = Field(default=[], max_length=60)


class RecipeCreate(RecipeSave):
    space_id: int


class RecipeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    space_id: int
    name: str
    instructions: str | None
    ingredients: list[IngredientOut]


class MealSet(BaseModel):
    """Uma receita OU um prato escrito (`text`), não os dois."""

    model_config = ConfigDict(str_strip_whitespace=True)

    space_id: int
    day: date
    meal: Literal["lunch", "dinner"]
    recipe_id: int | None = None
    text: str | None = Field(default=None, max_length=80)


class RecipeRef(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str


class MealOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    space_id: int
    day: date
    meal: str
    text: str | None
    recipe: RecipeRef | None
