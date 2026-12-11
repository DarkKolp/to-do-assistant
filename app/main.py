from datetime import date

from fastapi import Depends, FastAPI, HTTPException
from sqlalchemy.orm import Session

from app import services
from app.db import get_session
from app.schemas import TaskCreate, TaskOut

app = FastAPI()


@app.get("/health")
def check_status():
    return {"status": "ok"}


@app.post("/tasks", response_model=TaskOut, status_code=201)
def create_task(body: TaskCreate, session: Session = Depends(get_session)):
    return services.create_task(session, body.title, body.day)


@app.get("/tasks", response_model=list[TaskOut])
def list_tasks(day: date, session: Session = Depends(get_session)):
    return services.list_tasks_by_day(session, day)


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
