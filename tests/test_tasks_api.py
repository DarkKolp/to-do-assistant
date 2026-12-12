def test_create_task(client):
    response = client.post("/tasks", json={"title": "A", "day": "2026-12-11"})

    assert response.status_code == 201
    assert response.json() == {
        "id": 1,
        "title": "A",
        "day": "2026-12-11",
        "done": False,
        "series_id": None,
        "tags": [],
        "is_routine": False,
    }


def test_create_task_rejects_empty_title(client):
    response = client.post("/tasks", json={"title": "", "day": "2026-12-11"})

    assert response.status_code == 422


def test_list_tasks_by_day(client):
    client.post("/tasks", json={"title": "A", "day": "2026-12-11"})
    client.post("/tasks", json={"title": "B", "day": "2026-12-12"})

    response = client.get("/tasks", params={"day": "2026-12-11"})

    assert response.status_code == 200
    assert [task["title"] for task in response.json()] == ["A"]


def test_list_tasks_requires_day(client):
    assert client.get("/tasks").status_code == 422


def test_complete_task(client):
    task_id = client.post("/tasks", json={"title": "A", "day": "2026-12-11"}).json()["id"]

    response = client.post(f"/tasks/{task_id}/complete")

    assert response.status_code == 200
    assert response.json()["done"] is True


def test_complete_unknown_task_returns_404(client):
    assert client.post("/tasks/9999/complete").status_code == 404


def test_move_task_to_tomorrow(client):
    task_id = client.post("/tasks", json={"title": "A", "day": "2026-12-11"}).json()["id"]

    response = client.post(f"/tasks/{task_id}/move-to-tomorrow")

    assert response.status_code == 200
    assert response.json()["day"] == "2026-12-12"


def test_move_unknown_task_returns_404(client):
    assert client.post("/tasks/9999/move-to-tomorrow").status_code == 404
