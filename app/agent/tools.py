from datetime import date, datetime
from datetime import time as clock  # `time` é também o nome de um argumento do add_task

from sqlalchemy.orm import Session

from app import services
from app.models import User


def find_space(session: Session, user: User, name: str) -> int:
    """O id do espaço com este nome (sem contar maiúsculas nem espaços à volta)."""
    spaces = services.list_spaces(session, user.id)
    for space in spaces:
        if space.name.lower() == name.strip().lower():
            return space.id
    available = ", ".join(space.name for space in spaces)
    raise ValueError(f"Unknown space '{name}'. Available: {available}")


def list_tasks(session: Session, user: User, space: str, day: str) -> list[dict]:
    """As tarefas de um espaço num dia. O `id` é o que o modelo usa no complete_task."""
    space_id = find_space(session, user, space)
    tasks = services.list_tasks_by_day(session, user.id, space_id, date.fromisoformat(day))
    return [
        {
            "id": task.id,
            "title": task.title,
            "done": task.done,
            "time": hhmm(task.time),
        }
        for task in tasks
        if task.routine_id is None
    ]


def add_task(
    session: Session, user: User, space: str, day: str, title: str, time: str | None = None
) -> dict:
    """Cria uma tarefa (com hora, se o modelo a der) e devolve o que ficou guardado."""
    space_id = find_space(session, user, space)
    new_task = services.create_task(
        session,
        user.id,
        space_id,
        title,
        date.fromisoformat(day),
        # strptime aceita "9:00" e "09:00"; algo como "às 9h" dá ValueError e volta ao modelo
        time=datetime.strptime(time, "%H:%M").time() if time else None,
    )
    return {
        "id": new_task.id,
        "title": new_task.title,
        "day": new_task.day.isoformat(),
        "time": hhmm(new_task.time),
    }


def hhmm(value: clock | None) -> str | None:
    """O JSON não conhece o `time` do Python: vai como "09:00" (ou None)."""
    return value.isoformat(timespec="minutes") if value else None


def complete_task(session: Session, user: User, task_id: int) -> dict:
    """Marca uma tarefa como feita. O id vem do list_tasks."""
    task = services.complete_task(session, user.id, task_id)
    if task is None:
        raise ValueError(f"Task {task_id} not found. Use list_tasks to get the ids.")
    return {
        "id": task.id,
        "title": task.title,
        "done": task.done,
    }


def save_memory(session: Session, user: User, space: str, text: str) -> dict:
    """Guarda um facto num espaço. As regras (tamanho, limite) estão no serviço."""
    space_id = find_space(session, user, space)
    memory = services.create_memory(session, user.id, space_id, text)
    return {"id": memory.id, "text": memory.text}


# O mesmo limite que a página tem (ShoppingItemCreate em schemas.py).
MAX_ITEM_LENGTH = 80


def add_shopping_items(session: Session, user: User, space: str, names: list[str]) -> dict:
    """Junta produtos à lista de compras de um espaço partilhado.
    Valida tudo antes de gravar: ou entram todos, ou não entra nenhum."""
    space_id = find_space(session, user, space)
    # A página só mostra a lista nos espaços partilhados: no Pessoal ninguém a via.
    shared = [s for s in services.list_spaces(session, user.id) if s.kind == "shared"]
    if space_id not in [s.id for s in shared]:
        available = ", ".join(s.name for s in shared) or "none"
        raise ValueError(f"Only shared spaces have a shopping list. Available: {available}")

    names = [name.strip() for name in names]
    if not names or "" in names:
        raise ValueError("Give at least one product, and no empty names.")
    if any(len(name) > MAX_ITEM_LENGTH for name in names):
        raise ValueError(f"Each product name can have at most {MAX_ITEM_LENGTH} characters.")

    # O serviço não repete o que já está por comprar: devolve o que já lá estava.
    items = [services.add_shopping_item(session, user.id, space_id, name) for name in names]
    return {"on_the_list": [item.name for item in items]}


# Só para o ciclo escrito à mão (loop.py, fase 5): o grafo usa as ferramentas do make_tools
# (graph.py), por isso as novas, como a save_memory, não entram aqui.
# O modelo pede uma ferramenta pelo nome (texto); o ciclo usa isto para chegar à função.
TOOLS = {
    "list_tasks": list_tasks,
    "add_task": add_task,
    "complete_task": complete_task,
}


# O que o modelo vê de cada ferramenta (formato da API, em JSON Schema). Ele escolhe
# qual chamar e com que argumentos só a partir daqui: as descrições contam.
# `session` e `user` não aparecem: é o código que os passa, nunca o modelo.
SPACE = {
    "type": "string",
    "description": "Name of the space, exactly as in the user's spaces list (e.g. 'Pessoal').",
}
DAY = {"type": "string", "description": "Day in YYYY-MM-DD format, e.g. 2026-12-15."}

TOOL_SCHEMAS = [
    {
        "type": "function",
        "function": {
            "name": "list_tasks",
            "description": "List the tasks of one space on one day, with their ids and whether they are done.",
            "parameters": {
                "type": "object",
                "properties": {"space": SPACE, "day": DAY},
                "required": ["space", "day"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "add_task",
            "description": "Create a task in a space for a given day.",
            "parameters": {
                "type": "object",
                "properties": {
                    "space": SPACE,
                    "day": DAY,
                    "title": {
                        "type": "string",
                        "description": "Short title of the task, without the day or time.",
                    },
                    "time": {
                        "type": "string",
                        "description": "Time in HH:MM format, e.g. 09:00. Only if the user gives a time.",
                    },
                },
                "required": ["space", "day", "title"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "complete_task",
            "description": "Mark a task as done. Get the task id from list_tasks first.",
            "parameters": {
                "type": "object",
                "properties": {
                    "task_id": {"type": "integer", "description": "The task id from list_tasks."},
                },
                "required": ["task_id"],
            },
        },
    },
]
