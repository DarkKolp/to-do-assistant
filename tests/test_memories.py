"""As memórias do agente: quem as vê, o que se pode guardar e o limite por espaço.

Depois de gravar ou apagar, os testes fazem `session.rollback()`: deita fora tudo o que
não teve commit. Sem isso, um `commit` esquecido passava despercebido, porque a mesma
sessão vê as suas próprias alterações por gravar.
"""

import uuid

import pytest

from app import services


@pytest.fixture
def bob(session):
    return services.ensure_user(session, uuid.uuid4(), "bob@example.com")


def texts(session, user, space_id):
    return [memory.text for memory in services.list_memories(session, user.id, space_id)]


# ---------- criar e listar ----------


def test_created_memory_is_saved_and_listed(session, alice, space_id):
    memory = services.create_memory(session, alice.id, space_id, "Prefere treinar de manhã")
    session.rollback()

    assert texts(session, alice, space_id) == ["Prefere treinar de manhã"]
    assert memory.created_at is not None  # preenchido pelo Postgres (server_default)


def test_lists_from_oldest_to_newest(session, alice, space_id):
    # Fora da ordem alfabética, para o teste falhar se a ordenação for pelo texto.
    for text in ["Zebra", "Abelha", "Macaco"]:
        services.create_memory(session, alice.id, space_id, text)

    assert texts(session, alice, space_id) == ["Zebra", "Abelha", "Macaco"]


def test_lists_only_the_requested_space(session, alice, space_id):
    home = services.create_shared_space(session, alice.id, "Casa")
    services.create_memory(session, alice.id, space_id, "Prefere treinar de manhã")
    services.create_memory(session, alice.id, home.id, "Não comprar leite com lactose")

    assert texts(session, alice, space_id) == ["Prefere treinar de manhã"]
    assert texts(session, alice, home.id) == ["Não comprar leite com lactose"]


# ---------- regras ----------


def test_trims_the_text(session, alice, space_id):
    memory = services.create_memory(session, alice.id, space_id, "  Quer respostas curtas \n")
    assert memory.text == "Quer respostas curtas"


@pytest.mark.parametrize("text", ["", "   ", None])
def test_empty_text_is_rejected(session, alice, space_id, text):
    with pytest.raises(ValueError):
        services.create_memory(session, alice.id, space_id, text)
    assert texts(session, alice, space_id) == []


def test_text_length_limit(session, alice, space_id):
    longest = "a" * services.MAX_MEMORY_LENGTH
    # Os espaços à volta não contam: o texto é limpo antes de ser medido.
    services.create_memory(session, alice.id, space_id, f"  {longest}  ")

    with pytest.raises(ValueError, match=str(services.MAX_MEMORY_LENGTH)):
        services.create_memory(session, alice.id, space_id, longest + "a")
    assert texts(session, alice, space_id) == [longest]


def test_limit_is_per_space(session, alice, space_id, monkeypatch):
    monkeypatch.setattr(services, "MAX_MEMORIES_PER_SPACE", 2)
    home = services.create_shared_space(session, alice.id, "Casa")
    services.create_memory(session, alice.id, space_id, "um")
    services.create_memory(session, alice.id, space_id, "dois")

    with pytest.raises(ValueError):
        services.create_memory(session, alice.id, space_id, "três")
    # O Pessoal está cheio, mas a Casa tem a sua própria conta.
    services.create_memory(session, alice.id, home.id, "um")
    assert texts(session, alice, space_id) == ["um", "dois"]


# ---------- apagar ----------


def test_delete_removes_only_that_memory(session, alice, space_id):
    wrong = services.create_memory(session, alice.id, space_id, "É vegetariano")
    services.create_memory(session, alice.id, space_id, "Prefere treinar de manhã")

    assert services.delete_memory(session, alice.id, wrong.id) is True
    session.rollback()
    assert texts(session, alice, space_id) == ["Prefere treinar de manhã"]


def test_delete_unknown_memory_returns_false(session, alice):
    assert services.delete_memory(session, alice.id, 999) is False


# ---------- quem pode ----------


def test_non_member_cannot_read_write_or_delete(session, alice, bob, space_id):
    memory = services.create_memory(session, alice.id, space_id, "Prefere treinar de manhã")

    with pytest.raises(services.NotMemberError):
        services.list_memories(session, bob.id, space_id)
    with pytest.raises(services.NotMemberError):
        services.create_memory(session, bob.id, space_id, "Olá")
    with pytest.raises(services.NotMemberError):
        services.delete_memory(session, bob.id, memory.id)
    assert texts(session, alice, space_id) == ["Prefere treinar de manhã"]


def test_members_share_the_memories_of_a_shared_space(session, alice, bob):
    home = services.create_shared_space(session, alice.id, "Casa")
    services.add_member(session, alice.id, home.id, "bob@example.com")
    memory = services.create_memory(session, alice.id, home.id, "Não comprar leite com lactose")

    assert texts(session, bob, home.id) == ["Não comprar leite com lactose"]
    assert services.delete_memory(session, bob.id, memory.id) is True
