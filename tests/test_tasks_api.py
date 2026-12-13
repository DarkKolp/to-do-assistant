def test_create_task(client, space_id):
    response = client.post("/tasks", json={"space_id": space_id, "title": "A", "day": "2026-12-11"})

    assert response.status_code == 201
    assert response.json() == {
        "id": 1,
        "space_id": space_id,
        "title": "A",
        "day": "2026-12-11",
        "time": None,
        "done": False,
        "series_id": None,
        "routine_id": None,
        "tags": [],
    }


def test_create_task_rejects_empty_title(client, space_id):
    response = client.post("/tasks", json={"space_id": space_id, "title": "", "day": "2026-12-11"})

    assert response.status_code == 422


def test_list_tasks_by_day(client, space_id):
    client.post("/tasks", json={"space_id": space_id, "title": "A", "day": "2026-12-11"})
    client.post("/tasks", json={"space_id": space_id, "title": "B", "day": "2026-12-12"})

    response = client.get("/tasks", params={"space_id": space_id, "day": "2026-12-11"})

    assert response.status_code == 200
    assert [task["title"] for task in response.json()] == ["A"]


def test_list_tasks_requires_day(client):
    assert client.get("/tasks").status_code == 422


def test_complete_task(client, space_id):
    task_id = client.post("/tasks", json={"space_id": space_id, "title": "A", "day": "2026-12-11"}).json()["id"]

    response = client.post(f"/tasks/{task_id}/complete")

    assert response.status_code == 200
    assert response.json()["done"] is True


def test_complete_unknown_task_returns_404(client):
    assert client.post("/tasks/9999/complete").status_code == 404


def test_move_task_to_tomorrow(client, space_id):
    task_id = client.post("/tasks", json={"space_id": space_id, "title": "A", "day": "2026-12-11"}).json()["id"]

    response = client.post(f"/tasks/{task_id}/move-to-tomorrow")

    assert response.status_code == 200
    assert response.json()["day"] == "2026-12-12"


def test_move_unknown_task_returns_404(client):
    assert client.post("/tasks/9999/move-to-tomorrow").status_code == 404
