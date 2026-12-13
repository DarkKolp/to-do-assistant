"""Casa: lista de compras, receitas, ementa da semana e o alerta de ingredientes."""

import uuid
from datetime import date

import pytest

from app import services

MONDAY = date(2026, 12, 14)
SUNDAY = date(2026, 12, 20)


@pytest.fixture
def home(session, alice):
    return services.create_shared_space(session, alice.id, "Casa")


# ---------- compras ----------


def test_shopping_list_flow(session, alice, home):
    milk = services.add_shopping_item(session, alice.id, home.id, " Leite ", "2 l")
    services.add_shopping_item(session, alice.id, home.id, "Pão")
    again = services.add_shopping_item(session, alice.id, home.id, "leite")  # já lá está

    assert again.id == milk.id
    assert (milk.name, milk.quantity) == ("Leite", "2 l")

    services.update_shopping_item(session, alice.id, milk.id, bought=True)
    items = services.list_shopping(session, alice.id, home.id)
    assert [(i.name, i.bought) for i in items] == [("Pão", False), ("Leite", True)]

    # Comprado, o leite já pode voltar a entrar na lista.
    services.add_shopping_item(session, alice.id, home.id, "Leite")
    assert services.clear_bought(session, alice.id, home.id) == 1
    assert [i.name for i in services.list_shopping(session, alice.id, home.id)] == ["Pão", "Leite"]


def test_shopping_endpoints(client, home):
    item = client.post("/shopping", json={"space_id": home.id, "name": "Ovos", "quantity": "12"})
    item_id = item.json()["id"]

    assert item.status_code == 201
    assert client.patch(f"/shopping/{item_id}", json={"bought": True}).json()["bought"] is True
    assert client.patch(f"/shopping/{item_id}", json={"quantity": None}).json()["quantity"] is None
    assert client.post("/shopping/clear-bought", params={"space_id": home.id}).json() == {"deleted": 1}
    assert client.get("/shopping", params={"space_id": home.id}).json() == []
    assert client.delete(f"/shopping/{item_id}").status_code == 404


# ---------- receitas ----------


def test_recipe_with_ingredients_can_be_replaced(session, alice, home):
    recipe = services.create_recipe(
        session,
        alice.id,
        home.id,
        "Caril de grão",
        [("Grão cozido", "2 latas"), ("Cebola", None), ("  ", None)],
        "Refogar a cebola.",
    )
    assert [(i.name, i.quantity) for i in recipe.ingredients] == [
        ("Grão cozido", "2 latas"),
        ("Cebola", None),
    ]

    services.update_recipe(session, alice.id, recipe.id, "Caril", [("Grão", None)])
    [saved] = services.list_recipes(session, alice.id, home.id)
    assert (saved.name, saved.instructions) == ("Caril", None)
    assert [i.name for i in saved.ingredients] == ["Grão"]


def test_recipes_endpoints(client, home):
    created = client.post(
        "/recipes",
        json={"space_id": home.id, "name": "Sopa", "ingredients": [{"name": "Courgette", "quantity": "1"}]},
    ).json()
    updated = client.put(
        f"/recipes/{created['id']}", json={"name": "Sopa de legumes", "ingredients": []}
    )

    assert created["ingredients"] == [{"name": "Courgette", "quantity": "1"}]
    assert updated.json()["ingredients"] == []
    assert client.delete(f"/recipes/{created['id']}").status_code == 204
    assert client.get("/recipes", params={"space_id": home.id}).json() == []


# ---------- ementa ----------


def test_a_meal_slot_holds_one_thing_and_can_be_replaced(session, alice, home):
    soup = services.create_recipe(session, alice.id, home.id, "Sopa")

    services.set_meal(session, alice.id, home.id, MONDAY, "lunch", recipe_id=soup.id)
    services.set_meal(session, alice.id, home.id, MONDAY, "dinner", text="Restos")
    services.set_meal(session, alice.id, home.id, MONDAY, "lunch", text=" Pizza ")

    plan = services.list_meal_plan(session, alice.id, home.id, MONDAY, SUNDAY)
    assert [(e.meal, e.recipe_id, e.text) for e in plan] == [
        ("lunch", None, "Pizza"),
        ("dinner", None, "Restos"),
    ]


def test_meal_rules(session, alice, bob_home_recipe, home):
    with pytest.raises(ValueError):  # nem receita nem texto
        services.set_meal(session, alice.id, home.id, MONDAY, "lunch")
    with pytest.raises(ValueError):  # os dois
        services.set_meal(session, alice.id, home.id, MONDAY, "lunch", recipe_id=1, text="X")
    with pytest.raises(ValueError):  # refeição que não existe
        services.set_meal(session, alice.id, home.id, MONDAY, "snack", text="X")
    with pytest.raises(ValueError):  # receita de outro espaço
        services.set_meal(
            session, alice.id, home.id, MONDAY, "lunch", recipe_id=bob_home_recipe.id
        )


@pytest.fixture
def bob_home_recipe(session):
    bob = services.ensure_user(session, uuid.uuid4(), "bob@example.com")
    bobs = services.list_spaces(session, bob.id)[0]
    return services.create_recipe(session, bob.id, bobs.id, "Segredo")


def test_deleting_a_recipe_removes_it_from_the_menu(session, alice, home):
    soup = services.create_recipe(session, alice.id, home.id, "Sopa")
    services.set_meal(session, alice.id, home.id, MONDAY, "lunch", recipe_id=soup.id)

    services.delete_recipe(session, alice.id, soup.id)

    assert services.list_meal_plan(session, alice.id, home.id, MONDAY, SUNDAY) == []


def test_meal_plan_endpoints(client, home):
    recipe = client.post("/recipes", json={"space_id": home.id, "name": "Sopa"}).json()
    meal = client.put(
        "/meal-plan",
        json={"space_id": home.id, "day": "2026-12-14", "meal": "lunch", "recipe_id": recipe["id"]},
    )
    week = {"space_id": home.id, "start": "2026-12-14", "end": "2026-12-20"}

    assert meal.json()["recipe"] == {"id": recipe["id"], "name": "Sopa"}
    assert len(client.get("/meal-plan", params=week).json()) == 1
    assert client.put(
        "/meal-plan", json={"space_id": home.id, "day": "2026-12-14", "meal": "lunch"}
    ).status_code == 422
    assert client.delete(f"/meal-plan/{meal.json()['id']}").status_code == 204


# ---------- alerta ----------


def test_alert_lists_unbought_items_that_a_menu_recipe_needs(session, alice, home):
    soup = services.create_recipe(
        session, alice.id, home.id, "Sopa", [("Courgette", None), ("Cebola", None)]
    )
    curry = services.create_recipe(session, alice.id, home.id, "Caril", [("Grão", None)])
    services.set_meal(session, alice.id, home.id, MONDAY, "lunch", recipe_id=soup.id)
    services.set_meal(session, alice.id, home.id, date(2026, 12, 21), "lunch", recipe_id=curry.id)

    services.add_shopping_item(session, alice.id, home.id, "courgette ")  # maiúsculas e espaços não contam
    services.add_shopping_item(session, alice.id, home.id, "Cebolas")  # plural conta como diferente
    services.add_shopping_item(session, alice.id, home.id, "Grão")  # é da semana seguinte
    onion = services.add_shopping_item(session, alice.id, home.id, "Cebola")
    services.update_shopping_item(session, alice.id, onion.id, bought=True)  # já comprada

    assert services.missing_for_menu(session, alice.id, home.id, MONDAY, SUNDAY) == ["courgette"]


def test_alert_endpoint(client, home):
    week = {"space_id": home.id, "start": "2026-12-14", "end": "2026-12-20"}

    assert client.get("/meal-plan/missing", params=week).json() == []
