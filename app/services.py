import uuid
from datetime import timedelta

from sqlalchemy import exists, select
from sqlalchemy.orm import selectinload

from app.models import Space, SpaceMember, Tag, Task, User

MAX_REPEAT_DAYS = 366
# Maior intervalo que se pode listar de uma vez (a página pede no máximo um mês ou uma semana).
MAX_RANGE_DAYS = 400


class UnknownTagError(ValueError):
    """Foi pedida uma tag que não existe."""


class NotMemberError(Exception):
    """A pessoa não é membro do espaço."""


# ---------- pessoas, espaços e permissões ----------


def require_member(session, user_id, space_id):
    """A regra de acesso, num só sítio: todas as funções abaixo passam por aqui."""
    if session.get(SpaceMember, (space_id, user_id)) is None:
        raise NotMemberError("Not found")


def _join(session, user_id, space):
    session.add(space)
    session.flush()  # dá um id ao espaço, se for novo
    session.add(SpaceMember(space_id=space.id, user_id=user_id))


def ensure_user(session, user_id, email):
    """Cria a pessoa e o seu espaço "Pessoal" no primeiro pedido.
    Não pede permissões: o JWT já foi verificado."""
    user = session.get(User, user_id)
    if user is not None:
        return user
    user = User(id=user_id, email=email.lower() if email else None)
    session.add(user)
    session.flush()
    # A migração deixa as tarefas antigas num espaço "Pessoal" sem dono:
    # a primeira pessoa a entrar fica com ele.
    orphan = session.scalar(
        select(Space)
        .where(
            Space.kind == "personal",
            ~exists().where(SpaceMember.space_id == Space.id),
        )
        .limit(1)
        .with_for_update()
    )
    _join(session, user_id, orphan or Space(name="Pessoal", kind="personal"))
    session.commit()
    return user


def list_spaces(session, user_id):
    query = (
        select(Space)
        .join(SpaceMember, SpaceMember.space_id == Space.id)
        .where(SpaceMember.user_id == user_id)
        .order_by(Space.kind, Space.id)  # "personal" antes de "shared"
    )
    return session.scalars(query).all()


def _require_shared(session, user_id, space_id):
    """Só um membro mexe nos membros, e o espaço "Pessoal" é sempre de uma pessoa."""
    require_member(session, user_id, space_id)
    if session.get(Space, space_id).kind != "shared":
        raise ValueError("O espaço Pessoal é privado.")


def create_shared_space(session, user_id, name):
    space = Space(name=name.strip(), kind="shared")
    _join(session, user_id, space)
    session.commit()
    return space


def list_members(session, user_id, space_id):
    require_member(session, user_id, space_id)
    query = (
        select(User)
        .join(SpaceMember, SpaceMember.user_id == User.id)
        .where(SpaceMember.space_id == space_id)
        .order_by(User.email)
    )
    return session.scalars(query).all()


def add_member(session, user_id, space_id, email):
    _require_shared(session, user_id, space_id)
    person = session.scalar(select(User).where(User.email == email.strip().lower()))
    if person is None:
        raise ValueError(
            "Ninguém com esse email. Essa pessoa tem de entrar na app primeiro."
        )
    if session.get(SpaceMember, (space_id, person.id)) is None:
        session.add(SpaceMember(space_id=space_id, user_id=person.id))
        session.commit()
    return person


def remove_member(session, user_id, space_id, member_id):
    """Tirar outra pessoa ou sair. Devolve False se não era membro."""
    _require_shared(session, user_id, space_id)
    membership = session.get(SpaceMember, (space_id, member_id))
    if membership is None:
        return False
    # Um espaço sem ninguém ficava com tarefas que nunca mais ninguém via.
    if len(list_members(session, user_id, space_id)) == 1:
        raise ValueError("És a única pessoa neste espaço: não podes sair.")
    session.delete(membership)
    session.commit()
    return True


def _task_for(session, user_id, task_id):
    """A tarefa, se existir e a pessoa a puder ver (None se não existir)."""
    task = session.get(Task, task_id)
    if task is not None:
        require_member(session, user_id, task.space_id)
    return task


def _tags_from_ids(session, space_id, tag_ids):
    ids = set(tag_ids or [])
    if not ids:
        return []
    # Só tags deste espaço: não se pode colar numa tarefa a tag de outra pessoa.
    tags = list(
        session.scalars(select(Tag).where(Tag.id.in_(ids), Tag.space_id == space_id))
    )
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


def create_task(session, user_id, space_id, title, day, tag_ids=None):
    require_member(session, user_id, space_id)
    task = Task(
        space_id=space_id,
        title=title,
        day=day,
        tags=_tags_from_ids(session, space_id, tag_ids),
    )
    session.add(task)
    session.commit()
    return task


def create_repeating_tasks(
    session, user_id, space_id, title, day, weekdays, until, tag_ids=None
):
    """Cria uma tarefa por cada dia entre `day` e `until` cujo dia da semana esteja
    em `weekdays` (0 = segunda ... 6 = domingo). Ficam todas com o mesmo series_id."""
    require_member(session, user_id, space_id)
    if until < day:
        raise ValueError("'until' must not be before 'day'")
    if (until - day).days > MAX_REPEAT_DAYS:
        raise ValueError(f"A series can span at most {MAX_REPEAT_DAYS} days")
    if not weekdays or any(w not in range(7) for w in weekdays):
        raise ValueError("weekdays must be numbers from 0 (Monday) to 6 (Sunday)")

    tags = _tags_from_ids(session, space_id, tag_ids)
    series_id = uuid.uuid4().hex
    tasks = []
    current = day
    while current <= until:
        if current.weekday() in weekdays:
            tasks.append(
                Task(
                    space_id=space_id,
                    title=title,
                    day=current,
                    series_id=series_id,
                    tags=list(tags),
                )
            )
        current += timedelta(days=1)
    if not tasks:
        raise ValueError("No day in the range matches the chosen weekdays")

    session.add_all(tasks)
    session.commit()
    return tasks


def list_tasks_by_day(session, user_id, space_id, day):
    require_member(session, user_id, space_id)
    tasks = (
        select(Task)
        .where(Task.space_id == space_id, Task.day == day)
        .options(selectinload(Task.tags))
        .order_by(Task.id)
    )
    result = session.scalars(tasks)
    return result.all()


def list_tasks_between(session, user_id, space_id, start, end):
    """Todas as tarefas de `start` a `end`, inclusive (para a semana e o calendário)."""
    require_member(session, user_id, space_id)
    if end < start:
        raise ValueError("'end' must not be before 'start'")
    if (end - start).days > MAX_RANGE_DAYS:
        raise ValueError(f"A range can span at most {MAX_RANGE_DAYS} days")
    tasks = (
        select(Task)
        .where(Task.space_id == space_id, Task.day >= start, Task.day <= end)
        .options(selectinload(Task.tags))
        .order_by(Task.day, Task.id)
    )
    return session.scalars(tasks).all()


def update_task(
    session,
    user_id,
    task_id,
    *,
    title=None,
    day=None,
    done=None,
    tag_ids=None,
    scope="one",
):
    """Altera os campos recebidos (None = não mexer). Com scope 'following', o título
    e as tags aplicam-se também às tarefas seguintes da série; o dia e o estado só a esta."""
    task = _task_for(session, user_id, task_id)
    if task is None:
        return None
    tags = None if tag_ids is None else _tags_from_ids(session, task.space_id, tag_ids)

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


def delete_task(session, user_id, task_id, scope="one"):
    """Devolve False se a tarefa não existe."""
    task = _task_for(session, user_id, task_id)
    if task is None:
        return False
    for target in _series_targets(session, task, scope):
        session.delete(target)
    session.commit()
    return True


def complete_task(session, user_id, task_id):
    task = _task_for(session, user_id, task_id)
    if task is None:
        return None
    task.done = True
    session.commit()
    return task


def move_to_tomorrow(session, user_id, task_id):
    # "Amanhã" é relativo ao dia da própria tarefa: 2026-12-11 passa a 2026-12-12.
    task = _task_for(session, user_id, task_id)
    if task is None:
        return None
    task.day = task.day + timedelta(days=1)
    session.commit()
    return task


# ---------- tags ----------


def get_or_create_tag(session, user_id, space_id, name, description=None):
    require_member(session, user_id, space_id)
    name = name.strip().lower()  # "Estudo" e "estudo" são a mesma tag
    tag = session.scalar(select(Tag).where(Tag.space_id == space_id, Tag.name == name))
    if tag is None:
        tag = Tag(space_id=space_id, name=name, description=description)
        session.add(tag)
        session.commit()
    return tag


def list_tags(session, user_id, space_id):
    require_member(session, user_id, space_id)
    query = select(Tag).where(Tag.space_id == space_id).order_by(Tag.name)
    return session.scalars(query).all()
