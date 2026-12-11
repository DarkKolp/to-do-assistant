from datetime import date

from app import services

DAY = date(2026, 12, 11)


def test_create_task_saves_it_with_defaults(session):
    task = services.create_task(session, "Escrever o relatório", DAY)

    assert task.id is not None
    assert task.title == "Escrever o relatório"
    assert task.day == DAY
    assert task.done is False


def test_list_tasks_by_day_only_returns_that_day(session):
    services.create_task(session, "A", DAY)
    services.create_task(session, "B", DAY)
    services.create_task(session, "C", date(2026, 12, 12))

    titles = sorted(task.title for task in services.list_tasks_by_day(session, DAY))

    assert titles == ["A", "B"]


def test_list_tasks_by_day_empty_day_returns_empty_list(session):
    assert services.list_tasks_by_day(session, DAY) == []


def test_no_limit_of_tasks_per_day(session):
    for number in range(5):
        services.create_task(session, f"Tarefa {number}", DAY)

    assert len(services.list_tasks_by_day(session, DAY)) == 5


def test_complete_task_marks_it_done(session):
    task = services.create_task(session, "A", DAY)

    completed = services.complete_task(session, task.id)

    assert completed.done is True


def test_complete_task_unknown_id_returns_none(session):
    assert services.complete_task(session, 9999) is None


def test_move_to_tomorrow_changes_the_day(session):
    task = services.create_task(session, "A", DAY)

    moved = services.move_to_tomorrow(session, task.id)

    assert moved.day == date(2026, 12, 12)
    assert services.list_tasks_by_day(session, DAY) == []


def test_move_to_tomorrow_unknown_id_returns_none(session):
    assert services.move_to_tomorrow(session, 9999) is None
