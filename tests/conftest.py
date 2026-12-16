import os
import uuid

# Antes de importar a app: os testes nunca enviam traces para o Langfuse, mesmo
# com as chaves no .env (uma variável de ambiente ganha ao .env).
os.environ["LANGFUSE_PUBLIC_KEY"] = ""

import pytest
from fastapi.testclient import TestClient
from langgraph.checkpoint.memory import InMemorySaver
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

from app import services
from app.agent import graph
from app.agent.router import get_checkpointer
from app.auth import current_user
from app.config import settings
from app.db import get_session
from app.main import app
from app.models import Base

# Os testes usam uma base própria ("<nome>_test") no mesmo Postgres do Docker.
# Nunca tocam na base com as tuas tarefas reais.
_dev_url = make_url(settings.database_url)
TEST_DB = f"{_dev_url.database}_test"
TEST_URL = _dev_url.set(database=TEST_DB)


@pytest.fixture(scope="session")
def engine():
    # Cria a base de testes se ainda não existir (CREATE DATABASE não corre dentro de transação).
    admin = create_engine(TEST_URL.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        exists = conn.execute(
            text("select 1 from pg_database where datname = :name"), {"name": TEST_DB}
        ).scalar()
        if not exists:
            conn.execute(text(f'create database "{TEST_DB}"'))
    admin.dispose()

    engine = create_engine(TEST_URL)
    # A base de testes é descartável: recomeça sempre do zero, por isso uma coluna
    # nova no modelo aparece logo aqui, sem migrações.
    # Apaga o schema inteiro: também leva tabelas que já não existem no modelo.
    with engine.begin() as conn:
        conn.execute(text("drop schema public cascade"))
        conn.execute(text("create schema public"))
    Base.metadata.create_all(engine)
    yield engine
    engine.dispose()


@pytest.fixture
def session(engine):
    with sessionmaker(bind=engine)() as session:
        yield session

    # Corre sempre no fim de cada teste, mesmo que o teste falhe: deixa a base vazia.
    tables = ", ".join(table.name for table in Base.metadata.sorted_tables)
    with engine.begin() as conn:
        conn.execute(text(f"truncate {tables} restart identity cascade"))


@pytest.fixture(autouse=True)
def _settings(monkeypatch):
    # Os testes não dependem do que está no teu .env.
    monkeypatch.setattr(settings, "supabase_url", "https://teste.supabase.co")


@pytest.fixture
def alice(session):
    return services.ensure_user(session, uuid.uuid4(), "alice@example.com")


@pytest.fixture
def space_id(session, alice):
    """O espaço "Pessoal" da alice."""
    return services.list_spaces(session, alice.id)[0].id


@pytest.fixture
def client(session, alice):
    # A API passa a usar a sessão da base de testes, com a alice já "autenticada".
    app.dependency_overrides[get_session] = lambda: session
    app.dependency_overrides[current_user] = lambda: alice
    # Um só para o teste inteiro (fora do lambda): é ele que guarda a conversa entre pedidos.
    checkpointer = InMemorySaver()
    app.dependency_overrides[get_checkpointer] = lambda: checkpointer
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture
def use_model(monkeypatch):
    """use_model(FakeModel(...)): o agente passa a falar com esse modelo falso."""
    # Os testes nunca chamam o OpenRouter: a chave só tem de existir.
    monkeypatch.setattr(settings, "openrouter_api_key", "sk-or-test")

    def use(model):
        monkeypatch.setattr(graph, "chat_model", lambda agent: model)
        return model

    return use
