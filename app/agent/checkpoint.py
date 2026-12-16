"""Onde o LangGraph guarda o estado de cada conversa: no mesmo Postgres da app.

Tem ligações próprias, separadas da sessão do SQLAlchemy: cada checkpoint fica gravado
assim que o passo do grafo acaba, mesmo que o passo seguinte falhe.
"""

from langgraph.checkpoint.postgres import PostgresSaver
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool
from sqlalchemy.engine import make_url

from app.config import settings


def psycopg_url(url: str) -> str:
    """O "postgresql+psycopg://" é só do SQLAlchemy; o psycopg quer "postgresql://"."""
    # Sem o hide_password=False, a password saía como "***".
    return make_url(url).set(drivername="postgresql").render_as_string(hide_password=False)


# Criada fechada: quem a abre e fecha é o arranque da app (main.py).
pool = ConnectionPool(
    psycopg_url(settings.database_url),
    min_size=1,
    max_size=5,
    open=False,
    # Testa a ligação antes de a entregar: se o Postgres reiniciar, a pool troca-a por outra.
    check=ConnectionPool.check_connection,
    # O que o PostgresSaver exige das ligações (as mesmas opções do from_conn_string).
    kwargs={"autocommit": True, "prepare_threshold": 0, "row_factory": dict_row},
)

checkpointer = PostgresSaver(pool)
