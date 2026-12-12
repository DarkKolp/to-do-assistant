import uuid
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload
from app.models import Tag, Task

# Uma tarefa é uma "rotina" se tiver a tag com este nome. Não há tabela de rotinas.
ROUTINE_TAG = "rotina"
MAX_REPEAT_DAYS = 366
# Maior intervalo que se pode listar de uma vez (a página pede no máximo um mês ou uma semana).
MAX_RANGE_DAYS = 400


class UnknownTagError(ValueError):
    """Foi pedida uma tag que não existe."""


def _tags_from_ids(session, tag_ids):
    ids = set(tag_ids or [])
    if not ids:
        return []
    tags = list(session.scalars(select(Tag).where(Tag.id.in_(ids))))
    if len(tags) != len(ids):
        raise UnknownTagError("Unknown tag id")
    return tags


def _series_targets(session, task, scope):
    """A própria tarefa, ou (scope 'following') ela e as seguintes da mesma série."""
    if scope == "following" and task.series_id:
        return list(
            session.scalars(
                select(Task).where(
                    Task.series_id == task.series_id, Task.day >= task.day
                )
            )
        )
    return [task]


# ---------- tarefas ----------


def create_task(session, title, day, tag_ids=None):
    task = Task(title=title, day=day, tags=_tags_from_ids(session, tag_ids))
    session.add(task)
    session.commit()
    return task


def create_repeating_tasks(session, title, day, weekdays, until, tag_ids=None):
    """Cria uma tarefa por cada dia entre `day` e `until` cujo dia da semana esteja
    em `weekdays` (0 = segunda ... 6 = domingo). Ficam todas com o mesmo series_id."""
    if until < day:
        raise ValueError("'until' must not be before 'day'")
    if (until - day).days > MAX_REPEAT_DAYS:
        raise ValueError(f"A series can span at most {MAX_REPEAT_DAYS} days")
    if not weekdays or any(w not in range(7) for w in weekdays):
        raise ValueError("weekdays must be numbers from 0 (Monday) to 6 (Sunday)")

    tags = _tags_from_ids(session, tag_ids)
    series_id = uuid.uuid4().hex
    tasks = []
    current = day
    while current <= until:
        if current.weekday() in weekdays:
            tasks.append(
                Task(title=title, day=current, series_id=series_id, tags=list(tags))
            )
        current += timedelta(days=1)
    if not tasks:
        raise ValueError("No day in the range matches the chosen weekdays")

    session.add_all(tasks)
    session.commit()
    return tasks


def list_tasks_by_day(session, day):
    tasks = (
        select(Task)
        .where(Task.day == day)
        .options(selectinload(Task.tags))
        .order_by(Task.id)
    )
    result = session.scalars(tasks)
    return result.all()


def list_tasks_between(session, start, end):
    """Todas as tarefas de `start` a `end`, inclusive (para a semana e o calendário)."""
    if end < start:
        raise ValueError("'end' must not be before 'start'")
    if (end - start).days > MAX_RANGE_DAYS:
        raise ValueError(f"A range can span at most {MAX_RANGE_DAYS} days")
    tasks = (
        select(Task)
        .where(Task.day >= start, Task.day <= end)
        .options(selectinload(Task.tags))
        .order_by(Task.day, Task.id)
    )
    return session.scalars(tasks).all()


def update_task(
    session, task_id, *, title=None, day=None, done=None, tag_ids=None, scope="one"
):
    """Altera os campos recebidos (None = não mexer). Com scope 'following', o título
    e as tags aplicam-se também às tarefas seguintes da série; o dia e o estado só a esta."""
    task = session.get(Task, task_id)
    if task is None:
        return None
    tags = None if tag_ids is None else _tags_from_ids(session, tag_ids)

    for target in _series_targets(session, task, scope):
        if title is not None:
            target.title = title
        if tags is not None:
            target.tags = list(tags)
    if day is not None:
        task.day = day
    if done is not None:
        task.done = done
    session.commit()
    return task


def delete_task(session, task_id, scope="one"):
    """Devolve False se a tarefa não existe."""
    task = session.get(Task, task_id)
    if task is None:
        return False
    for target in _series_targets(session, task, scope):
        session.delete(target)
    session.commit()
    return True


def complete_task(session, task_id):
    task = session.get(Task, task_id)
    if task is None:
        return None
    task.done = True
    session.commit()
    return task


def move_to_tomorrow(session, task_id):
    # "Amanhã" é relativo ao dia da própria tarefa: 2026-12-11 passa a 2026-12-12.
    task = session.get(Task, task_id)
    if task is None:
        return None
    task.day = task.day + timedelta(days=1)
    session.commit()
    return task


# ---------- tags ----------


def get_or_create_tag(session, name, description=None):
    name = name.strip().lower()  # "Rotina" e "rotina" são a mesma tag
    tag = session.scalar(select(Tag).where(Tag.name == name))
    if tag is None:
        tag = Tag(name=name, description=description)
        session.add(tag)
        session.commit()
    return tag


def list_tags(session):
    get_or_create_tag(session, ROUTINE_TAG)  # a tag das rotinas existe sempre
    return session.scalars(select(Tag).order_by(Tag.name)).all()
