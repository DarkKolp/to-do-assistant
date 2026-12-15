"""O endpoint do chat: `POST /agent/{name}/messages`.

A página envia a conversa toda em cada mensagem (o servidor não guarda histórico
nesta fase) e recebe a resposta do agente. Cada mensagem fica num trace do Langfuse.
"""

from pathlib import Path
from typing import Literal

import openai
from fastapi import APIRouter, Depends, HTTPException
from langfuse import propagate_attributes
from langfuse.langchain import CallbackHandler
from langgraph.errors import GraphRecursionError
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.agent import loop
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


class Message(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=4000)


class Conversation(BaseModel):
    # Limite de mensagens: cada pedido envia a conversa inteira ao modelo, e isso paga-se.
    messages: list[Message] = Field(min_length=1, max_length=50)


class Reply(BaseModel):
    reply: str


@router.post("/{name}/messages", response_model=Reply)
def send_message(
    name: str,
    body: Conversation,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
):
    agent = AGENTS.get(name)
    if agent is None:
        raise HTTPException(status_code=404, detail="Agente não encontrado")
    if not settings.openrouter_api_key:
        raise HTTPException(status_code=503, detail="Agente por configurar")
    if body.messages[-1].role != "user":
        raise HTTPException(status_code=422, detail="A última mensagem tem de ser tua")

    messages = [message.model_dump() for message in body.messages]
    # Um trace por mensagem. O user_id é o UUID do Supabase (sem email nem nome).
    with langfuse.start_as_current_observation(
        name=f"agent:{name}", as_type="agent", input=messages
    ) as trace:
        # trace_name também nas chamadas ao modelo lá dentro: sem isto o painel
        # do Langfuse conta-as como "Unknown".
        with propagate_attributes(
            user_id=str(user.id), tags=[name], trace_name=f"agent:{name}"
        ):
            try:
                graph = build_graph(agent, session, user)
                config = {
                    "recursion_limit": 10,
                    # Uma ferramenta de cada vez: usam todas a mesma sessão da base, que não
                    # pode ser usada por várias threads ao mesmo tempo.
                    "max_concurrency": 1,
                    "callbacks": [CallbackHandler()],
                }
                result = graph.invoke({"messages": messages}, config=config)
                reply = result["messages"][-1].content or loop.GAVE_UP
            except openai.APIError as error:
                raise HTTPException(
                    status_code=502, detail=f"O modelo não respondeu: {error.message}"
                )
            except GraphRecursionError:
                reply = loop.GAVE_UP
        trace.update(output=reply)
    return {"reply": reply}
