"""Quem não é membro de um espaço não faz nada nele: um teste por função de serviço."""

import uuid
from datetime import date

import pytest

from app import services

DAY = date(2026, 12, 14)


@pytest.fixture
def bob(session):
    return services.ensure_user(session, uuid.uuid4(), "bob@example.com")


@pytest.fixture
def task(session, alice, space_id):
    return services.create_task(session, alice.id, space_id, "Privada", DAY)


@pytest.mark.parametrize(
    "call",
    [
        lambda s, u, space, task: services.create_task(s, u, space, "X", DAY),
        lambda s, u, space, task: services.create_repeating_tasks(
            s, u, space, "X", DAY, [0], DAY
        ),
        lambda s, u, space, task: services.list_tasks_by_day(s, u, space, DAY),
        lambda s, u, space, task: services.list_tasks_between(s, u, space, DAY, DAY),
        lambda s, u, space, task: services.update_task(s, u, task, title="X"),
        lambda s, u, space, task: services.delete_task(s, u, task),
        lambda s, u, space, task: services.complete_task(s, u, task),
        lambda s, u, space, task: services.move_to_tomorrow(s, u, task),
        lambda s, u, space, task: services.get_or_create_tag(s, u, space, "x"),
        lambda s, u, space, task: services.list_tags(s, u, space),
        lambda s, u, space, task: services.list_members(s, u, space),
        lambda s, u, space, task: services.add_member(s, u, space, "bob@example.com"),
        lambda s, u, space, task: services.remove_member(s, u, space, u),
    ],
    ids=[
        "create_task",
        "create_repeating_tasks",
        "list_tasks_by_day",
        "list_tasks_between",
        "update_task",
        "delete_task",
        "complete_task",
        "move_to_tomorrow",
        "get_or_create_tag",
        "list_tags",
        "list_members",
        "add_member",
        "remove_member",
    ],
)
def test_non_member_is_refused(session, alice, bob, space_id, task, call):
    with pytest.raises(services.NotMemberError):
        call(session, bob.id, space_id, task.id)

    [untouched] = services.list_tasks_by_day(session, alice.id, space_id, DAY)
    assert (untouched.title, untouched.day, untouched.done) == ("Privada", DAY, False)


def test_api_answers_404_for_someone_elses_space_and_task(client, session, bob):
    bobs = services.list_spaces(session, bob.id)[0].id
    task = services.create_task(session, bob.id, bobs, "Do bob", DAY)

    assert client.get("/tasks", params={"space_id": bobs, "day": DAY}).status_code == 404
    assert client.get("/tags", params={"space_id": bobs}).status_code == 404
    assert client.patch(f"/tasks/{task.id}", json={"title": "X"}).status_code == 404
    assert client.delete(f"/tasks/{task.id}").status_code == 404


def test_a_tag_from_another_space_cannot_be_used(session, alice, bob, space_id):
    bobs = services.list_spaces(session, bob.id)[0].id
    tag = services.get_or_create_tag(session, bob.id, bobs, "segredo")

    with pytest.raises(services.UnknownTagError):
        services.create_task(session, alice.id, space_id, "X", DAY, tag_ids=[tag.id])


def test_new_user_gets_only_a_personal_space(session, alice):
    services.ensure_user(session, alice.id, alice.email)  # repetir não duplica

    assert [s.kind for s in services.list_spaces(session, alice.id)] == ["personal"]


@pytest.fixture
def home(session, alice):
    return services.create_shared_space(session, alice.id, "Casa")


def test_a_member_can_share_a_space_by_email(session, alice, bob, home):
    task = services.create_task(session, alice.id, home.id, "Lixo", DAY)

    services.add_member(session, alice.id, home.id, " Bob@Example.com ")
    services.add_member(session, alice.id, home.id, "bob@example.com")  # repetir

    assert [p.email for p in services.list_members(session, bob.id, home.id)] == [
        "alice@example.com",
        "bob@example.com",
    ]
    assert services.complete_task(session, bob.id, task.id).done is True


def test_a_removed_member_loses_access(session, alice, bob, home):
    services.add_member(session, alice.id, home.id, bob.email)

    assert services.remove_member(session, alice.id, home.id, bob.id) is True

    with pytest.raises(services.NotMemberError):
        services.list_tasks_by_day(session, bob.id, home.id, DAY)


def test_sharing_rules(session, alice, bob, space_id, home):
    with pytest.raises(ValueError):  # o Pessoal não se partilha
        services.add_member(session, alice.id, space_id, bob.email)
    with pytest.raises(ValueError):  # essa pessoa nunca entrou
        services.add_member(session, alice.id, home.id, "ninguem@example.com")
    with pytest.raises(ValueError):  # a última pessoa não sai
        services.remove_member(session, alice.id, home.id, alice.id)


def test_sharing_endpoints(client, bob):
    home = client.post("/spaces", json={"name": " Casa "}).json()
    members = f"/spaces/{home['id']}/members"

    assert (home["name"], home["kind"]) == ("Casa", "shared")
    assert client.post(members, json={"email": "x@example.com"}).status_code == 422
    assert client.post(members, json={"email": bob.email}).status_code == 201
    assert len(client.get(members).json()) == 2
    assert client.delete(f"{members}/{bob.id}").status_code == 204
    assert client.delete(f"{members}/{bob.id}").status_code == 404


def test_first_user_inherits_the_space_left_by_the_migration(session):
    orphan = services.Space(name="Pessoal", kind="personal")
    session.add(orphan)
    session.commit()

    first = services.ensure_user(session, uuid.uuid4(), "um@example.com")
    second = services.ensure_user(session, uuid.uuid4(), "dois@example.com")

    assert [s.id for s in services.list_spaces(session, first.id)] == [orphan.id]
    assert [s.id for s in services.list_spaces(session, second.id)] != [orphan.id]
