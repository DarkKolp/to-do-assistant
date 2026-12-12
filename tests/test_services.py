from datetime import date

from app import services

DAY = date(2026, 12, 11)


def test_create_task_saves_it_with_defaults(session, alice, space_id):
    task = services.create_task(session, alice.id, space_id, "Escrever o relatório", DAY)

    assert task.id is not None
    assert task.title == "Escrever o relatório"
    assert task.day == DAY
    assert task.done is False


def test_list_tasks_by_day_only_returns_that_day(session, alice, space_id):
    services.create_task(session, alice.id, space_id, "A", DAY)
    services.create_task(session, alice.id, space_id, "B", DAY)
    services.create_task(session, alice.id, space_id, "C", date(2026, 12, 12))

    titles = sorted(task.title for task in services.list_tasks_by_day(session, alice.id, space_id, DAY))

    assert titles == ["A", "B"]


def test_list_tasks_by_day_empty_day_returns_empty_list(session, alice, space_id):
    assert services.list_tasks_by_day(session, alice.id, space_id, DAY) == []


def test_no_limit_of_tasks_per_day(session, alice, space_id):
    for number in range(5):
        services.create_task(session, alice.id, space_id, f"Tarefa {number}", DAY)

    assert len(services.list_tasks_by_day(session, alice.id, space_id, DAY)) == 5


def test_complete_task_marks_it_done(session, alice, space_id):
    task = services.create_task(session, alice.id, space_id, "A", DAY)

    completed = services.complete_task(session, alice.id, task.id)

    assert completed.done is True


def test_complete_task_unknown_id_returns_none(session, alice):
    assert services.complete_task(session, alice.id, 9999) is None


def test_move_to_tomorrow_changes_the_day(session, alice, space_id):
    task = services.create_task(session, alice.id, space_id, "A", DAY)

    moved = services.move_to_tomorrow(session, alice.id, task.id)

    assert moved.day == date(2026, 12, 12)
    assert services.list_tasks_by_day(session, alice.id, space_id, DAY) == []


def test_move_to_tomorrow_unknown_id_returns_none(session, alice):
    assert services.move_to_tomorrow(session, alice.id, 9999) is None
