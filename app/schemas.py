import uuid
from datetime import date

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
    tag_ids: list[int] = []


class TaskRepeat(TaskCreate):
    """Criar a mesma tarefa em vários dias: de `day` até `until`, nos `weekdays`
    escolhidos (0 = segunda ... 6 = domingo)."""

    weekdays: list[int] = Field(min_length=1)
    until: date

    @field_validator("weekdays")
    @classmethod
    def weekdays_between_0_and_6(cls, value):
        if any(not 0 <= weekday <= 6 for weekday in value):
            raise ValueError("weekdays must be numbers from 0 (Monday) to 6 (Sunday)")
        return sorted(set(value))


class TaskUpdate(BaseModel):
    """Só os campos enviados são alterados."""

    model_config = ConfigDict(str_strip_whitespace=True)

    title: str | None = Field(default=None, min_length=1)
    day: date | None = None
    done: bool | None = None
    tag_ids: list[int] | None = None


class TaskOut(BaseModel):
    """O que a API devolve de uma tarefa."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    space_id: int
    title: str
    day: date
    done: bool
    series_id: str | None
    tags: list[TagOut]
