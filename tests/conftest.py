import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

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
    Base.metadata.drop_all(engine)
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


@pytest.fixture
def client(session):
    # A API passa a usar a sessão da base de testes em vez da base real.
    app.dependency_overrides[get_session] = lambda: session
    yield TestClient(app)
    app.dependency_overrides.clear()
