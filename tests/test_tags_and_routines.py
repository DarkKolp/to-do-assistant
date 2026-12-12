from datetime import date

import pytest

from app import services

DAY = date(2026, 12, 14)  # segunda-feira


# ---------- tags ----------


def test_list_tags_always_has_the_routine_tag(client):
    names = [tag["name"] for tag in client.get("/tags").json()]

    assert names == ["rotina"]


def test_create_tag_normalizes_and_is_idempotent(client):
    first = client.post("/tags", json={"name": "  Estudo "}).json()
    second = client.post("/tags", json={"name": "estudo"}).json()

    assert first["name"] == "estudo"
    assert second["id"] == first["id"]


def test_create_tag_rejects_empty_name(client):
    assert client.post("/tags", json={"name": "   "}).status_code == 422


# ---------- rotina = tag "rotina" ----------


def test_task_with_routine_tag_is_a_routine(client):
    routine = next(t for t in client.get("/tags").json() if t["name"] == "rotina")
    other = client.post("/tags", json={"name": "saúde"}).json()

    as_routine = client.post(
        "/tasks", json={"title": "Alongar", "day": "2026-12-14", "tag_ids": [routine["id"]]}
    ).json()
    as_task = client.post(
        "/tasks", json={"title": "Comprar pão", "day": "2026-12-14", "tag_ids": [other["id"]]}
    ).json()

    assert as_routine["is_routine"] is True
    assert as_task["is_routine"] is False
    assert [tag["name"] for tag in as_task["tags"]] == ["saúde"]


def test_create_task_with_unknown_tag_returns_422(client):
    response = client.post(
        "/tasks", json={"title": "A", "day": "2026-12-14", "tag_ids": [999]}
    )

    assert response.status_code == 422


# ---------- repetir (cópias com dias da semana) ----------


def test_repeat_on_monday_and_wednesday(session):
    tasks = services.create_repeating_tasks(
        session, "Treino", DAY, weekdays=[0, 2], until=date(2026, 12, 27)
    )

    assert [task.day for task in tasks] == [
        date(2026, 12, 14),
        date(2026, 12, 16),
        date(2026, 12, 21),
        date(2026, 12, 23),
    ]
    assert len({task.series_id for task in tasks}) == 1
    assert tasks[0].series_id is not None


def test_repeat_every_day_for_a_week(session):
    tasks = services.create_repeating_tasks(
        session, "Água", DAY, weekdays=range(7), until=date(2026, 12, 20)
    )

    assert len(tasks) == 7


def test_repeat_copies_the_tags(session):
    tag = services.get_or_create_tag(session, "rotina")

    tasks = services.create_repeating_tasks(
        session, "Alongar", DAY, [0, 1, 2, 3, 4], date(2026, 12, 18), tag_ids=[tag.id]
    )

    assert len(tasks) == 5
    assert all([t.name for t in task.tags] == ["rotina"] for task in tasks)


@pytest.mark.parametrize(
    "weekdays, until",
    [
        ([0], date(2026, 12, 1)),  # until antes de day
        ([], date(2026, 12, 20)),  # sem dias da semana
        ([7], date(2026, 12, 20)),  # dia da semana inválido
        ([0], date(2028, 12, 20)),  # série demasiado longa
        ([6], date(2026, 12, 18)),  # nenhum domingo no intervalo
    ],
)
def test_repeat_rejects_invalid_input(session, weekdays, until):
    with pytest.raises(ValueError):
        services.create_repeating_tasks(session, "X", DAY, weekdays, until)


def test_repeat_endpoint_returns_the_created_tasks(client):
    response = client.post(
        "/tasks/repeat",
        json={"title": "Treino", "day": "2026-12-14", "weekdays": [0, 2], "until": "2026-12-20"},
    )

    assert response.status_code == 201
    assert [task["day"] for task in response.json()] == ["2026-12-14", "2026-12-16"]


def test_repeat_endpoint_rejects_a_bad_weekday(client):
    response = client.post(
        "/tasks/repeat",
        json={"title": "X", "day": "2026-12-14", "weekdays": [9], "until": "2026-12-20"},
    )

    assert response.status_code == 422


def test_repeat_endpoint_rejects_until_before_day(client):
    response = client.post(
        "/tasks/repeat",
        json={"title": "X", "day": "2026-12-14", "weekdays": [0], "until": "2026-12-01"},
    )

    assert response.status_code == 422
