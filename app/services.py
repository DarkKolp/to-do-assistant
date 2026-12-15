import uuid
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Literal

from sqlalchemy import delete, exists, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import selectinload

from app.models import (
    MealPlanEntry,
    Recipe,
    RecipeIngredient,
    Routine,
    RoutineCount,
    ShoppingItem,
    Space,
    SpaceMember,
    Tag,
    Task,
    User,
    Memory,
)

MAX_REPEAT_DAYS = 366
# Maior intervalo que se pode listar de uma vez (a página pede no máximo um mês ou uma semana).
MAX_RANGE_DAYS = 400
# As memórias vão todas no prompt do agente, em cada mensagem: estes limites evitam que cresça sem fim.
MAX_MEMORY_LENGTH = 200
MAX_MEMORIES_PER_SPACE = 50

# "one": só esta tarefa. "following": esta e as seguintes da mesma série (repetição).
Scope = Literal["one", "following"]
SCOPES = ("one", "following")
PERIODS = ("day", "week")
MEALS = ("lunch", "dinner")

# Valor por omissão de um parâmetro que aceita None com significado ("apagar a hora").
# Com ele distingue-se "não mexer" (não enviado) de "pôr a None" (enviado vazio).
UNSET = object()


class UnknownTagError(ValueError):
    """Foi pedida uma tag que não existe."""


class NotMemberError(Exception):
    """A pessoa não é membro do espaço."""


def _check_range(start, end):
    if end < start:
        raise ValueError("'end' must not be before 'start'")
    if (end - start).days > MAX_RANGE_DAYS:
        raise ValueError(f"A range can span at most {MAX_RANGE_DAYS} days")


def monday_of(day):
    return day - timedelta(days=day.weekday())


# ---------- pessoas, espaços e permissões ----------


def require_member(session, user_id, space_id):
    """A regra de acesso, num só sítio: todas as funções abaixo passam por aqui."""
    if session.get(SpaceMember, (space_id, user_id)) is None:
        raise NotMemberError("Not found")
    
def _require_shared(session, user_id, space_id):
    """Só um membro mexe nos membros, e o espaço "Pessoal" é sempre de uma pessoa."""
    require_member(session, user_id, space_id)
    if session.get(Space, space_id).kind != "shared":
        raise ValueError("O espaço Pessoal é privado.")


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
    if scope not in SCOPES:
        raise ValueError(f"scope must be one of {SCOPES}")
    if scope == "following" and task.series_id:
        return list(
            session.scalars(
                select(Task).where(
                    Task.series_id == task.series_id, Task.day >= task.day
                )
            )
        )
    return [task]


# ---------- memória ----------

def list_memories(session, user_id, space_id):
    """Lista todas as memórias do espaço do user."""
    require_member(session, user_id, space_id)
    query = (
        select(Memory)
        .where(Memory.space_id == space_id)
        .order_by(Memory.created_at, Memory.id)
    )
    return session.scalars(query).all()


def create_memory(session, user_id, space_id, text):
    """Cria uma nova memória no espaço selecionado."""
    require_member(session, user_id, space_id)
    text = _clean(text)
    if text is None:
        raise ValueError("A memória não pode estar vazia.")
    if len(text) > MAX_MEMORY_LENGTH:
        raise ValueError(f"A memória tem de ter no máximo {MAX_MEMORY_LENGTH} caracteres.")
    count = session.scalar(
        select(func.count()).select_from(Memory).where(Memory.space_id == space_id)
    )
    if count >= MAX_MEMORIES_PER_SPACE:
        raise ValueError(
            f"Este espaço já tem {MAX_MEMORIES_PER_SPACE} memórias. Apaga uma antes de guardar outra."
        )
    new_memory = Memory(space_id=space_id, text=text)
    session.add(new_memory)
    session.commit()
    return new_memory

def delete_memory(session, user_id, memory_id):
    memory = _in_space(session, user_id, Memory, memory_id)
    if memory is None:
        return False
    session.delete(memory)
    session.commit()
    return True


# ---------- tarefas ----------


def create_task(session, user_id, space_id, title, day, tag_ids=None, time=None):
    require_member(session, user_id, space_id)
    task = Task(
        space_id=space_id,
        title=title,
        day=day,
        time=time,
        tags=_tags_from_ids(session, space_id, tag_ids),
    )
    session.add(task)
    session.commit()
    return task


def create_repeating_tasks(
    session,
    user_id,
    space_id,
    title,
    day,
    weekdays,
    until,
    tag_ids=None,
    time=None,
    routine_id=None,
):
    """Cria uma tarefa por cada dia entre `day` e `until` cujo dia da semana esteja
    em `weekdays` (0 = segunda ... 6 = domingo). Ficam todas com o mesmo series_id.
    `routine_id` é usado por `add_routine_step`: as cópias ficam passos dessa rotina."""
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
                    time=time,
                    series_id=series_id,
                    routine_id=routine_id,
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
    _check_range(start, end)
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
    time=UNSET,
    scope="one",
):
    """Altera os campos recebidos (None = não mexer; na hora, None apaga-a e UNSET
    não mexe). Com scope 'following', o título, a hora e as tags aplicam-se também às
    tarefas seguintes da série; o dia e o estado só a esta."""
    task = _task_for(session, user_id, task_id)
    if task is None:
        return None
    tags = None if tag_ids is None else _tags_from_ids(session, task.space_id, tag_ids)

    for target in _series_targets(session, task, scope):
        if title is not None:
            target.title = title
        if tags is not None:
            target.tags = list(tags)
        if time is not UNSET:
            target.time = time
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


# ---------- rotinas e hábitos ----------


@dataclass
class DayProgress:
    day: date
    done: int
    total: int


@dataclass
class RoutineProgress:
    """Uma rotina com o progresso de um período. É o que a página e o agente leem."""

    id: int
    space_id: int
    name: str
    period: str
    target: int | None
    unit: str | None
    step: int
    done: int  # tarefas feitas no período, ou contagem do dia (hábito)
    total: int  # tarefas no período, ou meta do dia (hábito)
    tasks: list = field(default_factory=list)  # passos do período (vazio num hábito)
    week: list = field(default_factory=list)  # DayProgress de segunda a domingo

    @property
    def complete(self):
        return self.total > 0 and self.done >= self.total


def _routine_for(session, user_id, routine_id):
    routine = session.get(Routine, routine_id)
    if routine is not None:
        require_member(session, user_id, routine.space_id)
    return routine


def _has_steps(session, routine_id):
    return session.scalar(select(exists().where(Task.routine_id == routine_id)))


def create_routine(
    session, user_id, space_id, name, period="day", target=None, unit=None, step=1
):
    """Uma rotina de tarefas (sem `target`) ou um hábito (com `target`, conta por dia)."""
    require_member(session, user_id, space_id)
    if period not in PERIODS:
        raise ValueError(f"period must be one of {PERIODS}")
    if target is not None and period != "day":
        raise ValueError("Um hábito conta por dia: o período tem de ser 'day'.")
    routine = Routine(
        space_id=space_id,
        name=name.strip(),
        period=period,
        target=target,
        unit=unit,
        step=step,
    )
    session.add(routine)
    session.commit()
    return routine


def update_routine(
    session, user_id, routine_id, *, name=None, target=UNSET, unit=UNSET, step=None
):
    """Muda o nome, a meta, a unidade ou o passo do "+". Devolve None se não existir."""
    routine = _routine_for(session, user_id, routine_id)
    if routine is None:
        return None
    if target is not UNSET and target is not None:
        if routine.period != "day":
            raise ValueError("Um hábito conta por dia: o período tem de ser 'day'.")
        if routine.target is None and _has_steps(session, routine.id):
            raise ValueError("Esta rotina tem tarefas: não pode passar a hábito.")
    if name is not None:
        routine.name = name.strip()
    if target is not UNSET:
        routine.target = target
    if unit is not UNSET:
        routine.unit = unit
    if step is not None:
        routine.step = step
    session.commit()
    return routine


def delete_routine(session, user_id, routine_id):
    """Apaga a rotina, os passos (tarefas) e as contagens. False se não existir."""
    routine = _routine_for(session, user_id, routine_id)
    if routine is None:
        return False
    session.delete(routine)
    session.commit()
    return True


def add_routine_step(
    session, user_id, routine_id, title, day, until, weekdays=None, time=None
):
    """Junta um passo à rotina: uma tarefa por dia (rotina diária) ou por semana
    (rotina semanal, no dia da semana de `day`), de `day` até `until`.
    Devolve as tarefas criadas, ou None se a rotina não existir."""
    routine = _routine_for(session, user_id, routine_id)
    if routine is None:
        return None
    if routine.target is not None:
        raise ValueError("Um hábito não tem tarefas: conta-se com o '+'.")
    if weekdays is None:
        weekdays = list(range(7)) if routine.period == "day" else [day.weekday()]
    return create_repeating_tasks(
        session,
        user_id,
        routine.space_id,
        title,
        day,
        weekdays,
        until,
        time=time,
        routine_id=routine.id,
    )


def list_routines(session, user_id, space_id, day):
    """As rotinas do espaço com o progresso do dia `day` (ou da semana dele, numa
    rotina semanal), mais o progresso de cada dia dessa semana."""
    require_member(session, user_id, space_id)
    routines = session.scalars(
        select(Routine).where(Routine.space_id == space_id).order_by(Routine.id)
    ).all()
    if not routines:
        return []

    monday = monday_of(day)
    week = [monday + timedelta(days=i) for i in range(7)]
    ids = [routine.id for routine in routines]
    tasks = session.scalars(
        select(Task)
        .where(Task.routine_id.in_(ids), Task.day >= week[0], Task.day <= week[-1])
        .options(selectinload(Task.tags))
        .order_by(Task.day, Task.time.nulls_last(), Task.id)
    ).all()
    counts = {
        (c.routine_id, c.day): c.count
        for c in session.scalars(
            select(RoutineCount).where(
                RoutineCount.routine_id.in_(ids),
                RoutineCount.day >= week[0],
                RoutineCount.day <= week[-1],
            )
        )
    }

    result = []
    for routine in routines:
        if routine.target is not None:  # hábito
            days = [
                DayProgress(d, counts.get((routine.id, d), 0), routine.target)
                for d in week
            ]
            done, total, period_tasks = counts.get((routine.id, day), 0), routine.target, []
        else:
            own = [task for task in tasks if task.routine_id == routine.id]
            days = [
                DayProgress(
                    d,
                    sum(task.done for task in own if task.day == d),
                    sum(task.day == d for task in own),
                )
                for d in week
            ]
            period_tasks = own if routine.period == "week" else [t for t in own if t.day == day]
            done, total = sum(task.done for task in period_tasks), len(period_tasks)
        result.append(
            RoutineProgress(
                id=routine.id,
                space_id=routine.space_id,
                name=routine.name,
                period=routine.period,
                target=routine.target,
                unit=routine.unit,
                step=routine.step,
                done=done,
                total=total,
                tasks=period_tasks,
                week=days,
            )
        )
    return result


def add_to_count(session, user_id, routine_id, day, delta):
    """Soma `delta` (pode ser negativo) à contagem do hábito nesse dia, sem descer de 0.
    Devolve a contagem nova, ou None se a rotina não existir."""
    routine = _routine_for(session, user_id, routine_id)
    if routine is None:
        return None
    if routine.target is None:
        raise ValueError("Só os hábitos têm contagem.")
    # Um só comando no Postgres: cria a linha ou soma à que existe. Se duas pessoas
    # tocarem no "+" ao mesmo tempo, nenhuma das somas se perde.
    statement = (
        insert(RoutineCount)
        .values(routine_id=routine.id, day=day, count=max(delta, 0))
        .on_conflict_do_update(
            index_elements=[RoutineCount.routine_id, RoutineCount.day],
            set_={"count": func.greatest(RoutineCount.count + delta, 0)},
        )
        .returning(RoutineCount.count)
    )
    count = session.scalar(statement)
    session.commit()
    return count


# ---------- Casa: lista de compras ----------


def _in_space(session, user_id, model, object_id):
    """O objeto, se existir e a pessoa o puder ver (None se não existir)."""
    item = session.get(model, object_id)
    if item is not None:
        require_member(session, user_id, item.space_id)
    return item


def _clean(text):
    """Texto opcional: sem espaços à volta, e None em vez de vazio."""
    text = (text or "").strip()
    return text or None


def list_shopping(session, user_id, space_id):
    """Por comprar primeiro, comprados no fim; dentro de cada grupo, pela ordem em que entraram."""
    require_member(session, user_id, space_id)
    query = (
        select(ShoppingItem)
        .where(ShoppingItem.space_id == space_id)
        .order_by(ShoppingItem.bought, ShoppingItem.id)
    )
    return session.scalars(query).all()


def add_shopping_item(session, user_id, space_id, name, quantity=None):
    """Junta um produto. Se já está na lista por comprar (mesmo nome, sem contar
    maiúsculas), não o repete: devolve o que já lá está."""
    require_member(session, user_id, space_id)
    name = name.strip()
    existing = session.scalar(
        select(ShoppingItem).where(
            ShoppingItem.space_id == space_id,
            ShoppingItem.bought.is_(False),
            func.lower(ShoppingItem.name) == name.lower(),
        )
    )
    if existing is not None:
        return existing
    item = ShoppingItem(space_id=space_id, name=name, quantity=_clean(quantity))
    session.add(item)
    session.commit()
    return item


def update_shopping_item(
    session, user_id, item_id, *, name=None, quantity=UNSET, bought=None
):
    item = _in_space(session, user_id, ShoppingItem, item_id)
    if item is None:
        return None
    if name is not None:
        item.name = name.strip()
    if quantity is not UNSET:
        item.quantity = _clean(quantity)
    if bought is not None:
        item.bought = bought
    session.commit()
    return item


def delete_shopping_item(session, user_id, item_id):
    item = _in_space(session, user_id, ShoppingItem, item_id)
    if item is None:
        return False
    session.delete(item)
    session.commit()
    return True


def clear_bought(session, user_id, space_id):
    """Apaga os comprados. Devolve quantos apagou."""
    require_member(session, user_id, space_id)
    result = session.execute(
        delete(ShoppingItem).where(
            ShoppingItem.space_id == space_id, ShoppingItem.bought.is_(True)
        )
    )
    session.commit()
    return result.rowcount


# ---------- Casa: receitas ----------


def _ingredients(items):
    """[(nome, quantidade), …] → linhas de RecipeIngredient, sem nomes vazios."""
    return [
        RecipeIngredient(name=name.strip(), quantity=_clean(quantity))
        for name, quantity in items
        if name and name.strip()
    ]


def list_recipes(session, user_id, space_id):
    require_member(session, user_id, space_id)
    query = (
        select(Recipe)
        .where(Recipe.space_id == space_id)
        .options(selectinload(Recipe.ingredients))
        .order_by(func.lower(Recipe.name))
    )
    return session.scalars(query).all()


def create_recipe(session, user_id, space_id, name, ingredients=(), instructions=None):
    """`ingredients` é uma lista de pares (nome, quantidade); a quantidade pode ser None."""
    require_member(session, user_id, space_id)
    recipe = Recipe(
        space_id=space_id,
        name=name.strip(),
        instructions=_clean(instructions),
        ingredients=_ingredients(ingredients),
    )
    session.add(recipe)
    session.commit()
    return recipe


def update_recipe(session, user_id, recipe_id, name, ingredients=(), instructions=None):
    """Substitui a receita toda: nome, ingredientes e modo de fazer."""
    recipe = _in_space(session, user_id, Recipe, recipe_id)
    if recipe is None:
        return None
    recipe.name = name.strip()
    recipe.instructions = _clean(instructions)
    recipe.ingredients = _ingredients(ingredients)  # as antigas saem (delete-orphan)
    session.commit()
    return recipe


def delete_recipe(session, user_id, recipe_id):
    """Apaga a receita e as refeições da ementa que a usavam."""
    recipe = _in_space(session, user_id, Recipe, recipe_id)
    if recipe is None:
        return False
    session.delete(recipe)
    session.commit()
    return True


# ---------- Casa: ementa ----------


def list_meal_plan(session, user_id, space_id, start, end):
    require_member(session, user_id, space_id)
    _check_range(start, end)
    query = (
        select(MealPlanEntry)
        .where(
            MealPlanEntry.space_id == space_id,
            MealPlanEntry.day >= start,
            MealPlanEntry.day <= end,
        )
        .options(selectinload(MealPlanEntry.recipe))
        .order_by(MealPlanEntry.day, MealPlanEntry.meal.desc())  # "lunch" antes de "dinner"
    )
    return session.scalars(query).all()


def set_meal(session, user_id, space_id, day, meal, recipe_id=None, text=None):
    """Põe uma receita OU um prato escrito no almoço/jantar de um dia.
    Se já havia alguma coisa nessa refeição, é substituída."""
    require_member(session, user_id, space_id)
    if meal not in MEALS:
        raise ValueError(f"meal must be one of {MEALS}")
    text = _clean(text)
    if (recipe_id is None) == (text is None):
        raise ValueError("Escolhe uma receita ou escreve um prato (só um dos dois).")
    if recipe_id is not None:
        recipe = session.get(Recipe, recipe_id)
        if recipe is None or recipe.space_id != space_id:
            raise ValueError("Unknown recipe id")

    entry = session.scalar(
        select(MealPlanEntry).where(
            MealPlanEntry.space_id == space_id,
            MealPlanEntry.day == day,
            MealPlanEntry.meal == meal,
        )
    )
    if entry is None:
        entry = MealPlanEntry(space_id=space_id, day=day, meal=meal)
        session.add(entry)
    entry.recipe_id, entry.text = recipe_id, text
    session.commit()
    session.refresh(entry)  # carrega a receita nova
    return entry


def delete_meal(session, user_id, entry_id):
    entry = _in_space(session, user_id, MealPlanEntry, entry_id)
    if entry is None:
        return False
    session.delete(entry)
    session.commit()
    return True


def missing_for_menu(session, user_id, space_id, start, end):
    """O alerta da ementa: produtos por comprar na lista que são ingredientes de uma
    receita da ementa entre `start` e `end`. Compara nomes em minúsculas e sem
    espaços à volta ("cebola" e "cebolas" contam como diferentes)."""
    require_member(session, user_id, space_id)
    _check_range(start, end)
    needed = set(
        session.scalars(
            select(func.lower(func.trim(RecipeIngredient.name)))
            .join(MealPlanEntry, MealPlanEntry.recipe_id == RecipeIngredient.recipe_id)
            .where(
                MealPlanEntry.space_id == space_id,
                MealPlanEntry.day >= start,
                MealPlanEntry.day <= end,
            )
        )
    )
    return [
        item.name
        for item in list_shopping(session, user_id, space_id)
        if not item.bought and item.name.strip().lower() in needed
    ]
