"""O endpoint do chat: `POST /agent/{name}/messages`.

A página envia só a mensagem nova e o id da conversa. O histórico está no Postgres: o
LangGraph lê-o e grava-o (checkpoint.py). Cada mensagem fica num trace do Langfuse.
"""

import uuid
from pathlib import Path

import openai
from fastapi import APIRouter, Depends, HTTPException
from langfuse import propagate_attributes
from langfuse.langchain import CallbackHandler
from langgraph.errors import GraphRecursionError
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.agent import loop
from app.agent.checkpoint import checkpointer
from app.agent.config import load_agents
from app.agent.llm import langfuse
from app.auth import current_user
from app.config import settings
from app.db import get_session
from app.models import User
from app.agent.graph import build_graph

# Lido no arranque: uma config inválida impede a app de arrancar (fail fast).
AGENTS = load_agents(Path(__file__).parent / "agents.toml")

router = APIRouter(prefix="/agent")


def get_checkpointer():
    """Uma dependência, como o get_session: os testes trocam-na por um em memória."""
    return checkpointer


class NewMessage(BaseModel):
    conversation_id: uuid.UUID
    message: str = Field(min_length=1, max_length=4000)


class Reply(BaseModel):
    reply: str


@router.post("/{name}/messages", response_model=Reply)
def send_message(
    name: str,
    body: NewMessage,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
    checkpointer=Depends(get_checkpointer),
):
    agent = AGENTS.get(name)
    if agent is None:
        raise HTTPException(status_code=404, detail="Agente não encontrado")
    if not settings.openrouter_api_key:
        raise HTTPException(status_code=503, detail="Agente por configurar")

    # O user.id vem do login, nunca da página: mesmo sabendo o id de uma conversa,
    # ninguém abre a de outra pessoa.
    thread_id = f"{user.id}:{name}:{body.conversation_id}"
    # Um trace por mensagem. O user_id é o UUID do Supabase (sem email nem nome).
    with langfuse.start_as_current_observation(
        name=f"agent:{name}", as_type="agent", input=body.message
    ) as trace:
        # trace_name também nas chamadas ao modelo lá dentro: sem isto o painel
        # do Langfuse conta-as como "Unknown".
        with propagate_attributes(
            user_id=str(user.id), tags=[name], trace_name=f"agent:{name}"
        ):
            try:
                graph = build_graph(agent, session, user, checkpointer)
                config = {
                    "configurable": {"thread_id": thread_id},
                    "recursion_limit": 10,
                    # Uma ferramenta de cada vez: usam todas a mesma sessão da base, que não
                    # pode ser usada por várias threads ao mesmo tempo.
                    "max_concurrency": 1,
                    "callbacks": [CallbackHandler()],
                }
                result = graph.invoke(
                    {"messages": [{"role": "user", "content": body.message}]}, config=config
                )
                reply = result["messages"][-1].content or loop.GAVE_UP
            except openai.APIError as error:
                raise HTTPException(
                    status_code=502, detail=f"O modelo não respondeu: {error.message}"
                )
            except GraphRecursionError:
                reply = loop.GAVE_UP
        trace.update(output=reply)
    return {"reply": reply}
