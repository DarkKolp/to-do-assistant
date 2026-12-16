import uuid
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import Session

from app import services
from app.agent.checkpoint import checkpointer, pool
from app.agent.router import router as agent_router
from app.auth import current_user
from app.config import settings
from app.db import get_session
from app.models import User
from app.schemas import (
    CountChange,
    CountOut,
    MealOut,
    MealSet,
    MemberAdd,
    MemberOut,
    RecipeCreate,
    RecipeOut,
    RecipeSave,
    RoutineCreate,
    RoutineOut,
    RoutineSaved,
    RoutineStepCreate,
    RoutineUpdate,
    ShoppingItemCreate,
    ShoppingItemOut,
    ShoppingItemUpdate,
    SpaceCreate,
    SpaceOut,
    TagCreate,
    TagOut,
    TaskCreate,
    TaskOut,
    TaskRepeat,
    TaskUpdate,
)
from app.services import Scope


@asynccontextmanager
async def lifespan(app: FastAPI):
    """O que está antes do `yield` corre no arranque; o que está depois, ao fechar."""
    pool.open()
    try:
        # Cria as tabelas dos checkpoints se faltarem. Se já existirem, não faz nada.
        checkpointer.setup()
        yield
    finally:
        pool.close()


app = FastAPI(lifespan=lifespan)
app.include_router(agent_router)


@app.exception_handler(services.NotMemberError)
def not_member(request: Request, error: services.NotMemberError):
    # 404 e não 403: quem não é membro nem fica a saber se aquilo existe.
    return JSONResponse(status_code=404, content={"detail": "Not found"})


@app.exception_handler(ValueError)
def invalid_value(request: Request, error: ValueError):
    # Os serviços recusam pedidos inválidos com ValueError (inclui UnknownTagError):
    # para quem chama a API isso é um 422, com a explicação do serviço.
    return JSONResponse(status_code=422, content={"detail": str(error)})


def found(value, what="Not found"):
    """Os serviços devolvem None/False quando a coisa não existe: aqui isso vira 404."""
    if value is None or value is False:
        raise HTTPException(status_code=404, detail=what)
    return value


@app.get("/config")
def public_config():
    """O que a página precisa para fazer login. Nada aqui é secreto."""
    return {
        "supabase_url": settings.supabase_url,
        "supabase_publishable_key": settings.supabase_publishable_key,
    }


@app.get("/spaces", response_model=list[SpaceOut])
def list_spaces(
    user: User = Depends(current_user), session: Session = Depends(get_session)
):
    return services.list_spaces(session, user.id)


@app.post("/spaces", response_model=SpaceOut, status_code=201)
def create_space(
    body: SpaceCreate,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    return services.create_shared_space(session, user.id, body.name)


@app.get("/spaces/{space_id}/members", response_model=list[MemberOut])
def list_members(
    space_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    return services.list_members(session, user.id, space_id)


@app.post("/spaces/{space_id}/members", response_model=MemberOut, status_code=201)
def add_member(
    space_id: int,
    body: MemberAdd,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    return services.add_member(session, user.id, space_id, body.email)


@app.delete("/spaces/{space_id}/members/{member_id}", status_code=204)
def remove_member(
    space_id: int,
    member_id: uuid.UUID,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    found(services.remove_member(session, user.id, space_id, member_id))


@app.get("/health")
def check_status():
    return {"status": "ok"}


@app.post("/tasks", response_model=TaskOut, status_code=201)
def create_task(
    body: TaskCreate,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    return services.create_task(
        session, user.id, body.space_id, body.title, body.day, body.tag_ids, body.time
    )


@app.post("/tasks/repeat", response_model=list[TaskOut], status_code=201)
def create_repeating_tasks(
    body: TaskRepeat,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    return services.create_repeating_tasks(
        session,
        user.id,
        body.space_id,
        body.title,
        body.day,
        body.weekdays,
        body.until,
        body.tag_ids,
        body.time,
    )


@app.get("/tasks", response_model=list[TaskOut])
def list_tasks(
    space_id: int,
    day: date | None = None,
    start: date | None = None,
    end: date | None = None,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    if day is not None:
        return services.list_tasks_by_day(session, user.id, space_id, day)
    if start is not None and end is not None:
        return services.list_tasks_between(session, user.id, space_id, start, end)
    raise HTTPException(
        status_code=422, detail="Use 'day', or both 'start' and 'end'"
    )


@app.patch("/tasks/{task_id}", response_model=TaskOut)
def update_task(
    task_id: int,
    body: TaskUpdate,
    scope: Scope = "one",
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    task = services.update_task(
        session, user.id, task_id, scope=scope, **body.model_dump(exclude_unset=True)
    )
    return found(task, "Task not found")


@app.delete("/tasks/{task_id}", status_code=204)
def delete_task(
    task_id: int,
    scope: Scope = "one",
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    if not services.delete_task(session, user.id, task_id, scope):
        raise HTTPException(status_code=404, detail="Task not found")


@app.post("/tasks/{task_id}/complete", response_model=TaskOut)
def complete_task(
    task_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    task = services.complete_task(session, user.id, task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@app.post("/tasks/{task_id}/move-to-tomorrow", response_model=TaskOut)
def move_task_to_tomorrow(
    task_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    task = services.move_to_tomorrow(session, user.id, task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@app.get("/tags", response_model=list[TagOut])
def list_tags(
    space_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    return services.list_tags(session, user.id, space_id)


@app.post("/tags", response_model=TagOut, status_code=201)
def create_tag(
    body: TagCreate,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    return services.get_or_create_tag(
        session, user.id, body.space_id, body.name, body.description
    )


# ---------- rotinas e hábitos ----------


@app.get("/routines", response_model=list[RoutineOut])
def list_routines(
    space_id: int,
    day: date,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    """As rotinas com o progresso de `day` (ou da semana dele, nas semanais)."""
    return services.list_routines(session, user.id, space_id, day)


@app.post("/routines", response_model=RoutineSaved, status_code=201)
def create_routine(
    body: RoutineCreate,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    return services.create_routine(session, user.id, **body.model_dump())


@app.patch("/routines/{routine_id}", response_model=RoutineSaved)
def update_routine(
    routine_id: int,
    body: RoutineUpdate,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    routine = services.update_routine(
        session, user.id, routine_id, **body.model_dump(exclude_unset=True)
    )
    return found(routine, "Routine not found")


@app.delete("/routines/{routine_id}", status_code=204)
def delete_routine(
    routine_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    found(services.delete_routine(session, user.id, routine_id), "Routine not found")


@app.post("/routines/{routine_id}/steps", response_model=list[TaskOut], status_code=201)
def add_routine_step(
    routine_id: int,
    body: RoutineStepCreate,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    tasks = services.add_routine_step(session, user.id, routine_id, **body.model_dump())
    return found(tasks, "Routine not found")


@app.post("/routines/{routine_id}/count", response_model=CountOut)
def change_count(
    routine_id: int,
    body: CountChange,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    count = services.add_to_count(session, user.id, routine_id, body.day, body.delta)
    return {"day": body.day, "count": found(count, "Routine not found")}


# ---------- Casa: lista de compras ----------


@app.get("/shopping", response_model=list[ShoppingItemOut])
def list_shopping(
    space_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    return services.list_shopping(session, user.id, space_id)


@app.post("/shopping", response_model=ShoppingItemOut, status_code=201)
def add_shopping_item(
    body: ShoppingItemCreate,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    return services.add_shopping_item(
        session, user.id, body.space_id, body.name, body.quantity
    )


# Antes de /shopping/{item_id}: senão "clear-bought" era lido como um id.
@app.post("/shopping/clear-bought")
def clear_bought(
    space_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    return {"deleted": services.clear_bought(session, user.id, space_id)}


@app.patch("/shopping/{item_id}", response_model=ShoppingItemOut)
def update_shopping_item(
    item_id: int,
    body: ShoppingItemUpdate,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    item = services.update_shopping_item(
        session, user.id, item_id, **body.model_dump(exclude_unset=True)
    )
    return found(item, "Item not found")


@app.delete("/shopping/{item_id}", status_code=204)
def delete_shopping_item(
    item_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    found(services.delete_shopping_item(session, user.id, item_id), "Item not found")


# ---------- Casa: receitas ----------


@app.get("/recipes", response_model=list[RecipeOut])
def list_recipes(
    space_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    return services.list_recipes(session, user.id, space_id)


@app.post("/recipes", response_model=RecipeOut, status_code=201)
def create_recipe(
    body: RecipeCreate,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    return services.create_recipe(
        session,
        user.id,
        body.space_id,
        body.name,
        [(i.name, i.quantity) for i in body.ingredients],
        body.instructions,
    )


@app.put("/recipes/{recipe_id}", response_model=RecipeOut)
def update_recipe(
    recipe_id: int,
    body: RecipeSave,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    recipe = services.update_recipe(
        session,
        user.id,
        recipe_id,
        body.name,
        [(i.name, i.quantity) for i in body.ingredients],
        body.instructions,
    )
    return found(recipe, "Recipe not found")


@app.delete("/recipes/{recipe_id}", status_code=204)
def delete_recipe(
    recipe_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    found(services.delete_recipe(session, user.id, recipe_id), "Recipe not found")


# ---------- Casa: ementa ----------


@app.get("/meal-plan", response_model=list[MealOut])
def list_meal_plan(
    space_id: int,
    start: date,
    end: date,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    return services.list_meal_plan(session, user.id, space_id, start, end)


@app.get("/meal-plan/missing", response_model=list[str])
def missing_for_menu(
    space_id: int,
    start: date,
    end: date,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    """O alerta: produtos por comprar que fazem falta às receitas da ementa."""
    return services.missing_for_menu(session, user.id, space_id, start, end)


@app.put("/meal-plan", response_model=MealOut)
def set_meal(
    body: MealSet,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    return services.set_meal(session, user.id, **body.model_dump())


@app.delete("/meal-plan/{entry_id}", status_code=204)
def delete_meal(
    entry_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    found(services.delete_meal(session, user.id, entry_id), "Meal not found")


# Tem de ser a ÚLTIMA linha: o mount em "/" apanha todos os caminhos que ainda
# não tenham dono, por isso, se viesse antes, tapava os endpoints de cima.
app.mount(
    "/",
    StaticFiles(directory=Path(__file__).parent / "static", html=True),
    name="static",
)
