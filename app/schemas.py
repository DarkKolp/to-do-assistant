from datetime import date

from pydantic import BaseModel, ConfigDict, Field


class TaskCreate(BaseModel):
    """O que o cliente envia para criar uma tarefa."""

    title: str = Field(min_length=1)
    day: date


class TaskOut(BaseModel):
    """O que a API devolve de uma tarefa."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    day: date
    done: bool
