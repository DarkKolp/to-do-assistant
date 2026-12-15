"""O agente a juntar produtos à lista de compras, sem chamar o modelo verdadeiro."""

import threading
import time

import pytest
from langchain_core.messages import AIMessage

from app import services
from app.agent import graph, tools
from app.config import settings


@pytest.fixture
def home(session, alice):
    return services.create_shared_space(session, alice.id, "Casa")


def on_list(session, user, space_id):
    return [item.name for item in services.list_shopping(session, user.id, space_id)]


# ---------- a ferramenta ----------


def test_adds_several_products(session, alice, home):
    result = tools.add_shopping_items(session, alice, "casa", [" leite ", "ovos"])
    assert result == {"on_the_list": ["leite", "ovos"]}
    assert on_list(session, alice, home.id) == ["leite", "ovos"]


def test_does_not_repeat_what_is_already_there(session, alice, home):
    services.add_shopping_item(session, alice.id, home.id, "Leite")
    tools.add_shopping_items(session, alice, "Casa", ["leite", "pão"])
    assert on_list(session, alice, home.id) == ["Leite", "pão"]


@pytest.mark.parametrize("names", [[], ["leite", "  "], ["leite", "a" * 81]])
def test_one_invalid_name_adds_nothing(session, alice, home, names):
    with pytest.raises(ValueError):
        tools.add_shopping_items(session, alice, "Casa", names)
    assert on_list(session, alice, home.id) == []


def test_personal_space_has_no_list(session, alice, home, space_id):
    # O erro diz ao modelo que espaço deve usar.
    with pytest.raises(ValueError, match="Casa"):
        tools.add_shopping_items(session, alice, "Pessoal", ["leite"])
    assert on_list(session, alice, space_id) == []


# ---------- pelo endpoint, com o grafo ----------


class FakeModel:
    """Faz de modelo: primeiro pede as ferramentas, depois responde com texto."""

    def __init__(self, *calls):
        self.calls = calls
        self.received = []

    def bind_tools(self, allowed):
        self.tool_names = [tool.name for tool in allowed]
        return self

    def invoke(self, messages):
        self.received.append(messages)
        if len(self.received) > 1:
            return AIMessage("Feito.")
        return AIMessage(
            "",
            tool_calls=[
                {"name": name, "args": args, "id": f"call_{i}"}
                for i, (name, args) in enumerate(self.calls)
            ],
        )


def ask(client, monkeypatch, model):
    monkeypatch.setattr(settings, "openrouter_api_key", "sk-or-test")
    monkeypatch.setattr(graph, "chat_model", lambda agent: model)
    body = {"messages": [{"role": "user", "content": "Olá"}]}
    return client.post("/agent/personal/messages", json=body)


def test_agent_adds_to_the_list(client, monkeypatch, session, alice, home):
    model = FakeModel(("add_shopping_items", {"space": "Casa", "names": ["frango"]}))
    response = ask(client, monkeypatch, model)

    assert response.json() == {"reply": "Feito."}
    assert "add_shopping_items" in model.tool_names
    assert on_list(session, alice, home.id) == ["frango"]


def test_tools_run_one_at_a_time(client, monkeypatch, home):
    """Partilham a sessão da base: se corressem ao mesmo tempo, podiam estragá-la."""
    running, most = 0, 0
    lock = threading.Lock()

    def slow_tool(session, user, space, names):
        nonlocal running, most
        with lock:
            running += 1
            most = max(most, running)
        time.sleep(0.05)
        with lock:
            running -= 1
        return {"on_the_list": names}

    monkeypatch.setattr(tools, "add_shopping_items", slow_tool)
    call = ("add_shopping_items", {"space": "Casa", "names": ["leite"]})
    assert ask(client, monkeypatch, FakeModel(call, call, call)).status_code == 200
    assert most == 1
