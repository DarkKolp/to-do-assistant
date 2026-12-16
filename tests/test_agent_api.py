"""O endpoint do chat: o pedido, a conversa guardada e quem a pode continuar."""

import uuid

import httpx
import openai
import pytest
from fakes import FakeModel, asks
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langgraph.checkpoint.postgres import PostgresSaver
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from app import services
from app.agent import loop, tools
from app.agent.checkpoint import psycopg_url
from app.agent.graph import MAX_HISTORY, history_for_model
from app.agent.router import AGENTS, get_checkpointer
from app.auth import current_user
from app.config import settings
from app.main import app

URL = "/agent/personal/messages"
DAY = {"space": "Pessoal", "day": "2026-12-16"}


def say(client, text="Olá", conversation=None):
    body = {"conversation_id": str(conversation or uuid.uuid4()), "message": text}
    return client.post(URL, json=body)


# ---------- o pedido ----------


def test_replies_with_the_model_answer(client, use_model):
    model = use_model(FakeModel("Olá! Em que posso ajudar?"))
    response = say(client)
    assert response.status_code == 200
    assert response.json() == {"reply": "Olá! Em que posso ajudar?"}
    assert model.history == ["Olá"]
    # O prompt e as ferramentas são os do agente pedido.
    assert model.system.startswith(AGENTS["personal"].prompt)
    assert model.tool_names == AGENTS["personal"].tools


def test_unknown_agent_is_404(client, use_model):
    body = {"conversation_id": str(uuid.uuid4()), "message": "Olá"}
    assert client.post("/agent/nope/messages", json=body).status_code == 404


def test_without_key_is_503(client, monkeypatch):
    monkeypatch.setattr(settings, "openrouter_api_key", None)
    assert say(client).status_code == 503


@pytest.mark.parametrize(
    "change", [{"conversation_id": "1"}, {"message": ""}, {"message": "a" * 4001}]
)
def test_invalid_message_is_422(client, use_model, change):
    model = use_model(FakeModel())
    body = {"conversation_id": str(uuid.uuid4()), "message": "Olá"} | change
    assert client.post(URL, json=body).status_code == 422
    assert model.received == []


def test_model_failure_is_502(client, use_model):
    request = httpx.Request("POST", "https://openrouter.ai")
    use_model(FakeModel(openai.APIConnectionError(request=request)))
    assert say(client).status_code == 502


def test_gives_up_when_the_model_never_stops_asking(client, use_model):
    use_model(FakeModel(*[asks(("list_tasks", DAY)) for _ in range(10)]))
    assert say(client).json() == {"reply": loop.GAVE_UP}


# ---------- a conversa guardada ----------


def test_conversation_continues(client, use_model):
    model = use_model(FakeModel("Um.", "Dois."))
    conversation = uuid.uuid4()
    say(client, "Primeira", conversation)
    say(client, "Segunda", conversation)
    assert model.history == ["Primeira", "Um.", "Segunda"]


def test_new_id_starts_from_zero(client, use_model):
    model = use_model(FakeModel("Um.", "Dois."))
    say(client, "Primeira")
    say(client, "Segunda")
    assert model.history == ["Segunda"]


def test_nobody_continues_another_persons_conversation(client, use_model, session):
    model = use_model(FakeModel("Guardado.", "Olá, Bob."))
    conversation = uuid.uuid4()
    say(client, "Segredo da Alice", conversation)

    bob = services.ensure_user(session, uuid.uuid4(), "bob@example.com")
    app.dependency_overrides[current_user] = lambda: bob
    say(client, "O que disse ela?", conversation)
    assert model.history == ["O que disse ela?"]


def test_conversation_survives_a_tool_crash(client, use_model, monkeypatch):
    """O pedido de ferramenta fica guardado sem resposta: não pode voltar ao modelo."""

    def crash(*args):
        raise RuntimeError("base em baixo")

    model = use_model(FakeModel(asks(("list_tasks", DAY)), "Já voltei."))
    conversation = uuid.uuid4()
    with monkeypatch.context() as patch:
        patch.setattr(tools, "list_tasks", crash)
        with pytest.raises(RuntimeError):
            say(client, "O que tenho hoje?", conversation)

    assert say(client, "E agora?", conversation).json() == {"reply": "Já voltei."}
    assert model.history == ["O que tenho hoje?", "E agora?"]


def test_conversation_is_kept_in_postgres(client, use_model, engine):
    """O mesmo com o PostgresSaver verdadeiro, e uma pool nova entre as duas mensagens,
    como se a app tivesse reiniciado."""
    model = use_model(FakeModel("Um.", "Dois."))
    conversation = uuid.uuid4()
    url = psycopg_url(engine.url.render_as_string(hide_password=False))
    options = {"autocommit": True, "prepare_threshold": 0, "row_factory": dict_row}
    for text in ["Primeira", "Segunda"]:
        with ConnectionPool(url, min_size=1, kwargs=options) as pool:
            saver = PostgresSaver(pool)
            saver.setup()
            app.dependency_overrides[get_checkpointer] = lambda: saver
            assert say(client, text, conversation).status_code == 200
    assert model.history == ["Primeira", "Um.", "Segunda"]


# ---------- o que segue para o modelo ----------


def test_long_history_is_cut_at_a_user_message():
    messages = []
    for _ in range(20):
        call = asks(("list_tasks", DAY))
        result = ToolMessage("{}", tool_call_id=call.tool_calls[0]["id"])
        messages += [HumanMessage("pergunta"), call, result, AIMessage("resposta")]

    sent = history_for_model(messages)
    assert len(sent) <= MAX_HISTORY
    assert sent == messages[-len(sent) :]  # as últimas, por ordem
    assert isinstance(sent[0], HumanMessage)
