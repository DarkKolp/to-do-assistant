from datetime import date
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import Session

from app import services
from app.db import get_session
from app.schemas import (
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
MAX_RANGE_DAYS = 400


@app.get("/health")
def check_status():
    return {"status": "ok"}


@app.post("/tasks", response_model=TaskOut, status_code=201)
def create_task(body: TaskCreate, session: Session = Depends(get_session)):
    try:
        return services.create_task(session, body.title, body.day, body.tag_ids)
    except services.UnknownTagError as error:
        raise HTTPException(status_code=422, detail=str(error))


@app.post("/tasks/repeat", response_model=list[TaskOut], status_code=201)
def create_repeating_tasks(body: TaskRepeat, session: Session = Depends(get_session)):
    try:
        return services.create_repeating_tasks(
            session, body.title, body.day, body.weekdays, body.until, body.tag_ids
        )
    except ValueError as error:  # inclui UnknownTagError
        raise HTTPException(status_code=422, detail=str(error))


@app.get("/tasks", response_model=list[TaskOut])
def list_tasks(
    day: date | None = None,
    start: date | None = None,
    end: date | None = None,
    session: Session = Depends(get_session),
):
    if day is not None:
        return services.list_tasks_by_day(session, day)
    if start is not None and end is not None:
        if end < start or (end - start).days > MAX_RANGE_DAYS:
            raise HTTPException(status_code=422, detail="Invalid date range")
        return services.list_tasks_between(session, start, end)
    raise HTTPException(
        status_code=422, detail="Use 'day', or both 'start' and 'end'"
    )


@app.patch("/tasks/{task_id}", response_model=TaskOut)
def update_task(
    task_id: int,
    body: TaskUpdate,
    scope: Scope = "one",
    session: Session = Depends(get_session),
):
    try:
        task = services.update_task(
            session, task_id, scope=scope, **body.model_dump(exclude_unset=True)
        )
    except services.UnknownTagError as error:
        raise HTTPException(status_code=422, detail=str(error))
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@app.delete("/tasks/{task_id}", status_code=204)
def delete_task(
    task_id: int, scope: Scope = "one", session: Session = Depends(get_session)
):
    if not services.delete_task(session, task_id, scope):
        raise HTTPException(status_code=404, detail="Task not found")


@app.post("/tasks/{task_id}/complete", response_model=TaskOut)
def complete_task(task_id: int, session: Session = Depends(get_session)):
    task = services.complete_task(session, task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@app.post("/tasks/{task_id}/move-to-tomorrow", response_model=TaskOut)
def move_task_to_tomorrow(task_id: int, session: Session = Depends(get_session)):
    task = services.move_to_tomorrow(session, task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@app.get("/tags", response_model=list[TagOut])
def list_tags(session: Session = Depends(get_session)):
    return services.list_tags(session)


@app.post("/tags", response_model=TagOut, status_code=201)
def create_tag(body: TagCreate, session: Session = Depends(get_session)):
    return services.get_or_create_tag(session, body.name, body.description)


# Tem de ser a ÚLTIMA linha: o mount em "/" apanha todos os caminhos que ainda
# não tenham dono, por isso, se viesse antes, tapava os endpoints de cima.
app.mount(
    "/",
    StaticFiles(directory=Path(__file__).parent / "static", html=True),
    name="static",
)
