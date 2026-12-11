from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session
from app.models import Task


def create_task(session, title, day):
    task = Task(title=title, day=day)
    session.add(task)
    session.commit()
    return task

def list_tasks_by_day(session, day):
    tasks = select(Task).where(Task.day == day)
    result = session.scalars(tasks)
    return result.all()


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
