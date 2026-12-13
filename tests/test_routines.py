"""Rotinas (de tarefas, diárias ou semanais), hábitos com contagem e a hora nas tarefas."""

from datetime import date, time

import pytest

from app import services

MONDAY = date(2026, 12, 14)
WEDNESDAY = date(2026, 12, 16)
SUNDAY = date(2026, 12, 20)


def by_name(session, alice, space_id, day):
    return {r.name: r for r in services.list_routines(session, alice.id, space_id, day)}


def test_daily_routine_steps_are_tasks_on_every_day(session, alice, space_id):
    routine = services.create_routine(session, alice.id, space_id, " Manhã ")
    services.add_routine_step(session, alice.id, routine.id, "Fazer a cama", MONDAY, SUNDAY)
    tasks = services.add_routine_step(
        session, alice.id, routine.id, "Skincare", MONDAY, SUNDAY, time=time(8)
    )

    assert routine.name == "Manhã"
    assert len(tasks) == 7
    assert {t.routine_id for t in tasks} == {routine.id}
    assert {t.time for t in tasks} == {time(8)}

    [progress] = services.list_routines(session, alice.id, space_id, WEDNESDAY)
    assert (progress.done, progress.total, progress.complete) == (0, 2, False)
    assert [t.title for t in progress.tasks] == ["Skincare", "Fazer a cama"]  # hora primeiro


def test_daily_routine_is_complete_when_all_its_tasks_of_the_day_are_done(
    session, alice, space_id
):
    routine = services.create_routine(session, alice.id, space_id, "Manhã")
    services.add_routine_step(session, alice.id, routine.id, "Cama", MONDAY, SUNDAY)
    services.add_routine_step(session, alice.id, routine.id, "Vitaminas", MONDAY, SUNDAY)
    progress = by_name(session, alice, space_id, WEDNESDAY)["Manhã"]
    for task in progress.tasks:
        services.complete_task(session, alice.id, task.id)

    progress = by_name(session, alice, space_id, WEDNESDAY)["Manhã"]
    assert (progress.done, progress.total, progress.complete) == (2, 2, True)
    # Na semana, só a quarta ficou completa.
    assert [(d.done, d.total) for d in progress.week][1:4] == [(0, 2), (2, 2), (0, 2)]


def test_weekly_routine_counts_the_whole_week(session, alice, space_id):
    routine = services.create_routine(session, alice.id, space_id, "Semana", period="week")
    tasks = services.add_routine_step(
        session, alice.id, routine.id, "Lavar o carro", MONDAY, date(2027, 1, 10)
    )
    services.add_routine_step(session, alice.id, routine.id, "Contas", WEDNESDAY, SUNDAY)
    services.complete_task(session, alice.id, tasks[0].id)

    assert [t.day for t in tasks] == [MONDAY, date(2026, 12, 21), date(2026, 12, 28), date(2027, 1, 4)]
    progress = by_name(session, alice, space_id, SUNDAY)["Semana"]
    assert (progress.done, progress.total) == (1, 2)


def test_habit_counts_per_day_and_never_below_zero(session, alice, space_id):
    habit = services.create_routine(
        session, alice.id, space_id, "Água", target=8, unit="copos", step=1
    )

    assert services.add_to_count(session, alice.id, habit.id, MONDAY, 3) == 3
    assert services.add_to_count(session, alice.id, habit.id, MONDAY, 5) == 8
    assert services.add_to_count(session, alice.id, habit.id, WEDNESDAY, -2) == 0

    progress = by_name(session, alice, space_id, MONDAY)["Água"]
    assert (progress.done, progress.total, progress.complete) == (8, 8, True)
    assert progress.tasks == []
    assert [d.done for d in progress.week] == [8, 0, 0, 0, 0, 0, 0]


def test_a_routine_is_either_tasks_or_a_count(session, alice, space_id):
    habit = services.create_routine(session, alice.id, space_id, "Água", target=8)
    routine = services.create_routine(session, alice.id, space_id, "Manhã")
    services.add_routine_step(session, alice.id, routine.id, "Cama", MONDAY, MONDAY)

    with pytest.raises(ValueError):  # um hábito não tem tarefas
        services.add_routine_step(session, alice.id, habit.id, "X", MONDAY, MONDAY)
    with pytest.raises(ValueError):  # uma rotina de tarefas não tem contagem
        services.add_to_count(session, alice.id, routine.id, MONDAY, 1)
    with pytest.raises(ValueError):  # com tarefas, não passa a hábito
        services.update_routine(session, alice.id, routine.id, target=3)
    with pytest.raises(ValueError):  # um hábito conta por dia
        services.create_routine(session, alice.id, space_id, "X", period="week", target=3)
    with pytest.raises(ValueError):
        services.create_routine(session, alice.id, space_id, "X", period="month")


def test_deleting_a_routine_deletes_its_tasks_and_counts(session, alice, space_id):
    routine = services.create_routine(session, alice.id, space_id, "Manhã")
    services.add_routine_step(session, alice.id, routine.id, "Cama", MONDAY, SUNDAY)
    services.create_task(session, alice.id, space_id, "Avulsa", MONDAY)

    assert services.delete_routine(session, alice.id, routine.id) is True
    assert services.delete_routine(session, alice.id, routine.id) is False
    assert [t.title for t in services.list_tasks_by_day(session, alice.id, space_id, MONDAY)] == ["Avulsa"]


def test_routines_endpoints(client, space_id):
    habit = client.post(
        "/routines", json={"space_id": space_id, "name": "Flexões", "target": 50, "step": 10}
    ).json()
    routine = client.post("/routines", json={"space_id": space_id, "name": "Manhã"}).json()
    steps = client.post(
        f"/routines/{routine['id']}/steps",
        json={"title": "Skincare", "day": "2026-12-14", "until": "2026-12-15", "time": "08:00"},
    )
    count = client.post(f"/routines/{habit['id']}/count", json={"day": "2026-12-14", "delta": 10})

    assert steps.status_code == 201
    assert [t["time"] for t in steps.json()] == ["08:00:00", "08:00:00"]
    assert count.json() == {"day": "2026-12-14", "count": 10}

    listed = client.get("/routines", params={"space_id": space_id, "day": "2026-12-14"}).json()
    assert [(r["name"], r["done"], r["total"]) for r in listed] == [("Flexões", 10, 50), ("Manhã", 0, 1)]
    assert len(listed[0]["week"]) == 7

    renamed = client.patch(f"/routines/{routine['id']}", json={"name": "Rotina da manhã"})
    assert renamed.json()["name"] == "Rotina da manhã"
    # Regra do serviço → 422 com a explicação.
    refused = client.post(
        f"/routines/{habit['id']}/steps", json={"title": "X", "day": "2026-12-14", "until": "2026-12-14"}
    )
    assert refused.status_code == 422
    assert client.delete(f"/routines/{routine['id']}").status_code == 204
    assert client.delete(f"/routines/{routine['id']}").status_code == 404


def test_task_time_can_be_set_and_cleared(client, space_id):
    task = client.post(
        "/tasks", json={"space_id": space_id, "title": "Skincare", "day": "2026-12-14", "time": "22:00"}
    ).json()
    assert task["time"] == "22:00:00"

    untouched = client.patch(f"/tasks/{task['id']}", json={"title": "Skincare da noite"}).json()
    assert untouched["time"] == "22:00:00"

    cleared = client.patch(f"/tasks/{task['id']}", json={"time": None}).json()
    assert cleared["time"] is None


def test_unknown_scope_is_refused(session, alice, space_id):
    task = services.create_task(session, alice.id, space_id, "X", MONDAY)

    with pytest.raises(ValueError):
        services.delete_task(session, alice.id, task.id, scope="all")
