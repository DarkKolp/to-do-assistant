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


# ---------- rotinas e Casa: as mesmas regras ----------


@pytest.fixture
def owned(session, alice, space_id):
    """Uma coisa de cada tipo, todas da alice."""
    routine = services.create_routine(session, alice.id, space_id, "Manhã")
    habit = services.create_routine(session, alice.id, space_id, "Água", target=8)
    item = services.add_shopping_item(session, alice.id, space_id, "Leite")
    recipe = services.create_recipe(session, alice.id, space_id, "Sopa")
    meal = services.set_meal(session, alice.id, space_id, DAY, "lunch", text="Sopa")
    return {"routine": routine.id, "habit": habit.id, "item": item.id, "recipe": recipe.id, "meal": meal.id}


@pytest.mark.parametrize(
    "call",
    [
        lambda s, u, space, o: services.list_routines(s, u, space, DAY),
        lambda s, u, space, o: services.create_routine(s, u, space, "X"),
        lambda s, u, space, o: services.update_routine(s, u, o["routine"], name="X"),
        lambda s, u, space, o: services.delete_routine(s, u, o["routine"]),
        lambda s, u, space, o: services.add_routine_step(s, u, o["routine"], "X", DAY, DAY),
        lambda s, u, space, o: services.add_to_count(s, u, o["habit"], DAY, 1),
        lambda s, u, space, o: services.list_shopping(s, u, space),
        lambda s, u, space, o: services.add_shopping_item(s, u, space, "X"),
        lambda s, u, space, o: services.update_shopping_item(s, u, o["item"], bought=True),
        lambda s, u, space, o: services.delete_shopping_item(s, u, o["item"]),
        lambda s, u, space, o: services.clear_bought(s, u, space),
        lambda s, u, space, o: services.list_recipes(s, u, space),
        lambda s, u, space, o: services.create_recipe(s, u, space, "X"),
        lambda s, u, space, o: services.update_recipe(s, u, o["recipe"], "X"),
        lambda s, u, space, o: services.delete_recipe(s, u, o["recipe"]),
        lambda s, u, space, o: services.list_meal_plan(s, u, space, DAY, DAY),
        lambda s, u, space, o: services.set_meal(s, u, space, DAY, "dinner", text="X"),
        lambda s, u, space, o: services.delete_meal(s, u, o["meal"]),
        lambda s, u, space, o: services.missing_for_menu(s, u, space, DAY, DAY),
    ],
    ids=[
        "list_routines",
        "create_routine",
        "update_routine",
        "delete_routine",
        "add_routine_step",
        "add_to_count",
        "list_shopping",
        "add_shopping_item",
        "update_shopping_item",
        "delete_shopping_item",
        "clear_bought",
        "list_recipes",
        "create_recipe",
        "update_recipe",
        "delete_recipe",
        "list_meal_plan",
        "set_meal",
        "delete_meal",
        "missing_for_menu",
    ],
)
def test_non_member_is_refused_on_routines_and_home(session, alice, bob, space_id, owned, call):
    with pytest.raises(services.NotMemberError):
        call(session, bob.id, space_id, owned)

    assert [r.name for r in services.list_routines(session, alice.id, space_id, DAY)] == ["Manhã", "Água"]
    assert [i.bought for i in services.list_shopping(session, alice.id, space_id)] == [False]
    assert [r.name for r in services.list_recipes(session, alice.id, space_id)] == ["Sopa"]
    assert len(services.list_meal_plan(session, alice.id, space_id, DAY, DAY)) == 1
