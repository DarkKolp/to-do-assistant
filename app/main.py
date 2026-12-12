import uuid
from datetime import date
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import Session

from app import services
from app.auth import current_user
from app.config import settings
from app.db import get_session
from app.models import User
from app.schemas import (
    MemberAdd,
    MemberOut,
    SpaceCreate,
    SpaceOut,
    TagCreate,
    TagOut,
    TaskCreate,
    TaskOut,
    TaskRepeat,
    TaskUpdate,
)

app = FastAPI()

# "one": só esta tarefa. "following": esta e as seguintes da mesma série (repetição).
Scope = Literal["one", "following"]


@app.exception_handler(services.NotMemberError)
def not_member(request: Request, error: services.NotMemberError):
    # 404 e não 403: quem não é membro nem fica a saber se aquilo existe.
    return JSONResponse(status_code=404, content={"detail": "Not found"})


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
    try:
        return services.add_member(session, user.id, space_id, body.email)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error))


@app.delete("/spaces/{space_id}/members/{member_id}", status_code=204)
def remove_member(
    space_id: int,
    member_id: uuid.UUID,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    try:
        removed = services.remove_member(session, user.id, space_id, member_id)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error))
    if not removed:
        raise HTTPException(status_code=404, detail="Not found")


@app.get("/health")
def check_status():
    return {"status": "ok"}


@app.post("/tasks", response_model=TaskOut, status_code=201)
def create_task(
    body: TaskCreate,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    try:
        return services.create_task(
            session, user.id, body.space_id, body.title, body.day, body.tag_ids
        )
    except services.UnknownTagError as error:
        raise HTTPException(status_code=422, detail=str(error))


@app.post("/tasks/repeat", response_model=list[TaskOut], status_code=201)
def create_repeating_tasks(
    body: TaskRepeat,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    try:
        return services.create_repeating_tasks(
            session,
            user.id,
            body.space_id,
            body.title,
            body.day,
            body.weekdays,
            body.until,
            body.tag_ids,
        )
    except ValueError as error:  # inclui UnknownTagError
        raise HTTPException(status_code=422, detail=str(error))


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
        try:
            return services.list_tasks_between(session, user.id, space_id, start, end)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error))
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
    try:
        task = services.update_task(
            session, user.id, task_id, scope=scope, **body.model_dump(exclude_unset=True)
        )
    except services.UnknownTagError as error:
        raise HTTPException(status_code=422, detail=str(error))
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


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


# Tem de ser a ÚLTIMA linha: o mount em "/" apanha todos os caminhos que ainda
# não tenham dono, por isso, se viesse antes, tapava os endpoints de cima.
app.mount(
    "/",
    StaticFiles(directory=Path(__file__).parent / "static", html=True),
    name="static",
)
