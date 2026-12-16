"""As memórias no prompt do agente e a ferramenta que as guarda."""

import uuid

import pytest
from fakes import FakeModel, asks

from app import services
from app.agent import tools
from app.agent.memory import memory_text


@pytest.fixture
def home(session, alice):
    return services.create_shared_space(session, alice.id, "Casa")


def say(client, text="Olá"):
    body = {"conversation_id": str(uuid.uuid4()), "message": text}
    return client.post("/agent/personal/messages", json=body)


def test_text_groups_memories_by_space(session, alice, space_id, home):
    services.create_memory(session, alice.id, space_id, "Prefere treinar de manhã")
    services.create_memory(session, alice.id, space_id, "Quer respostas curtas")
    services.create_memory(session, alice.id, home.id, "Não comprar leite com lactose")
    assert memory_text(session, alice) == (
        "## Pessoal\n"
        "- Prefere treinar de manhã\n"
        "- Quer respostas curtas\n"
        "## Casa\n"
        "- Não comprar leite com lactose"
    )


def test_text_is_empty_without_memories(session, alice, home):
    assert memory_text(session, alice) == ""


def test_text_never_has_another_persons_memories(session, alice, space_id):
    services.create_memory(session, alice.id, space_id, "Segredo da Alice")
    bob = services.ensure_user(session, uuid.uuid4(), "bob@example.com")
    assert memory_text(session, bob) == ""


def test_save_memory_tool(session, alice, home):
    saved = tools.save_memory(session, alice, " casa ", "Não comprar leite com lactose")
    memories = services.list_memories(session, alice.id, home.id)
    assert [(m.id, m.text) for m in memories] == [(saved["id"], saved["text"])]


def test_save_memory_in_unknown_space_lists_the_available_ones(session, alice):
    with pytest.raises(ValueError, match="Pessoal"):
        tools.save_memory(session, alice, "Trabalho", "Um facto")


def test_saved_memory_reaches_the_next_conversation(client, use_model):
    call = ("save_memory", {"space": "Pessoal", "text": "Prefere treinar de manhã"})
    model = use_model(FakeModel(asks(call), "Guardei.", "De manhã."))
    say(client, "Prefiro treinar de manhã")
    say(client, "A que horas gosto de treinar?")
    # Conversa nova: o histórico só tem a pergunta, o facto vem no system prompt.
    assert model.history == ["A que horas gosto de treinar?"]
    assert "- Prefere treinar de manhã" in model.system


def test_tool_error_goes_back_to_the_model(client, use_model):
    call = ("save_memory", {"space": "Pessoal", "text": "a" * 201})
    model = use_model(FakeModel(asks(call), "Não consegui guardar."))
    assert say(client).status_code == 200
    assert "200" in model.history[-1]  # o erro diz-lhe o limite
