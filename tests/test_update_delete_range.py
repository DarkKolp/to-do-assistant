from datetime import date, timedelta

import pytest

from app import services

DAY = date(2026, 12, 14)  # segunda-feira


def make_series(session, **kwargs):
    """Treino às segundas e quartas, de 14 a 27 de dezembro: 4 tarefas."""
    return services.create_repeating_tasks(
        session, "Treino", DAY, [0, 2], date(2026, 12, 27), **kwargs
    )


# ---------- intervalo ----------


def test_list_between_includes_both_ends(client):
    for day in ["2026-12-13", "2026-12-14", "2026-12-20", "2026-12-21"]:
        client.post("/tasks", json={"title": day, "day": day})

    response = client.get("/tasks", params={"start": "2026-12-14", "end": "2026-12-20"})

    assert [task["day"] for task in response.json()] == ["2026-12-14", "2026-12-20"]


def test_list_between_needs_both_ends_and_a_valid_range(client):
    assert client.get("/tasks", params={"start": "2026-12-14"}).status_code == 422
    bad = client.get("/tasks", params={"start": "2026-12-20", "end": "2026-12-14"})
    assert bad.status_code == 422
    too_long = client.get("/tasks", params={"start": "2020-01-01", "end": "2026-12-14"})
    assert too_long.status_code == 422


def test_list_between_service_enforces_the_range_rules(session):
    # A regra vive no serviço: quem o chama sem passar pela API (o agente) também a cumpre.
    with pytest.raises(ValueError):
        services.list_tasks_between(session, date(2026, 12, 20), date(2026, 12, 14))
    start = date(2026, 1, 1)
    with pytest.raises(ValueError):
        services.list_tasks_between(
            session, start, start + timedelta(days=services.MAX_RANGE_DAYS + 1)
        )
    at_limit = services.list_tasks_between(
        session, start, start + timedelta(days=services.MAX_RANGE_DAYS)
    )
    assert at_limit == []


# ---------- editar ----------


def test_update_changes_only_the_fields_sent(session):
    task = services.create_task(session, "A", DAY)

    updated = services.update_task(session, task.id, title="B")

    assert (updated.title, updated.day, updated.done) == ("B", DAY, False)


def test_update_can_reopen_a_completed_task(session):
    task = services.create_task(session, "A", DAY)
    services.complete_task(session, task.id)

    reopened = services.update_task(session, task.id, done=False)

    assert reopened.done is False


def test_update_replaces_and_clears_tags(session):
    tag = services.get_or_create_tag(session, "estudo")
    task = services.create_task(session, "A", DAY, tag_ids=[tag.id])

    assert services.update_task(session, task.id, tag_ids=[]).tags == []


def test_update_unknown_task_returns_none(session):
    assert services.update_task(session, 9999, title="X") is None


def test_update_following_changes_title_but_not_the_day_of_the_others(session):
    first, second, third, fourth = make_series(session)

    services.update_task(
        session, second.id, title="Corrida", day=date(2026, 12, 17), scope="following"
    )

    assert first.title == "Treino"
    assert [second.title, third.title, fourth.title] == ["Corrida"] * 3
    assert second.day == date(2026, 12, 17)  # o dia só muda na tarefa editada
    assert third.day == date(2026, 12, 21)


def test_update_one_leaves_the_rest_of_the_series_alone(session):
    first, second, *_ = make_series(session)

    services.update_task(session, first.id, title="Corrida", scope="one")

    assert second.title == "Treino"


def test_patch_endpoint(client):
    task_id = client.post("/tasks", json={"title": "A", "day": "2026-12-14"}).json()["id"]

    response = client.patch(f"/tasks/{task_id}", json={"title": "B", "done": True})

    assert response.status_code == 200
    assert response.json()["title"] == "B"
    assert response.json()["done"] is True


def test_patch_endpoint_errors(client):
    assert client.patch("/tasks/9999", json={"title": "X"}).status_code == 404
    task_id = client.post("/tasks", json={"title": "A", "day": "2026-12-14"}).json()["id"]
    assert client.patch(f"/tasks/{task_id}", json={"title": ""}).status_code == 422
    assert client.patch(f"/tasks/{task_id}", json={"tag_ids": [999]}).status_code == 422
    assert client.patch(f"/tasks/{task_id}?scope=bogus", json={}).status_code == 422


# ---------- eliminar ----------


def test_delete_one(session):
    task = services.create_task(session, "A", DAY)

    assert services.delete_task(session, task.id) is True
    assert services.list_tasks_by_day(session, DAY) == []


def test_delete_unknown_task_returns_false(session):
    assert services.delete_task(session, 9999) is False


def test_delete_a_task_with_tags_keeps_the_tag(session):
    tag = services.get_or_create_tag(session, "estudo")
    task = services.create_task(session, "A", DAY, tag_ids=[tag.id])

    services.delete_task(session, task.id)

    assert [t.name for t in services.list_tags(session)] == ["estudo", "rotina"]


def test_delete_following_removes_this_and_later_but_keeps_earlier(session):
    first, second, third, fourth = make_series(session)

    services.delete_task(session, third.id, scope="following")

    remaining = services.list_tasks_between(session, date(2026, 12, 1), date(2026, 12, 31))
    assert [task.id for task in remaining] == [first.id, second.id]


def test_delete_one_in_a_series_keeps_the_others(session):
    first, second, third, fourth = make_series(session)

    services.delete_task(session, second.id, scope="one")

    remaining = services.list_tasks_between(session, date(2026, 12, 1), date(2026, 12, 31))
    assert [task.id for task in remaining] == [first.id, third.id, fourth.id]


def test_delete_endpoint(client):
    task_id = client.post("/tasks", json={"title": "A", "day": "2026-12-14"}).json()["id"]

    assert client.delete(f"/tasks/{task_id}").status_code == 204
    assert client.get("/tasks", params={"day": "2026-12-14"}).json() == []
    assert client.delete(f"/tasks/{task_id}").status_code == 404
