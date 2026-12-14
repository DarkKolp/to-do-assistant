"""O ciclo do agente (tool calling). Fase 5, passo 3: escreve-o o Nuno.

O endpoint `/agent/{name}/messages` chama `run_agent` e devolve o texto que ela
devolver. Até lá, responde 501.
"""

from sqlalchemy.orm import Session

from app.agent.config import AgentConfig
from app.models import User


def run_agent(
    agent: AgentConfig, messages: list[dict], user: User, session: Session
) -> str:
    """Responde à conversa e devolve o texto final do agente.

    - `agent`: a config do agente (modelo, prompt, ferramentas, temperatura).
    - `messages`: a conversa até agora, já validada, no formato da API:
      [{"role": "user" | "assistant", "content": "..."}]. A última é da pessoa.
    - `user` e `session`: quem fala e a sessão da base, para as ferramentas
      chamarem os serviços (`app.services`) com `user.id`.

    O cliente do modelo está em `app.agent.llm.llm_client()`.
    """
    raise NotImplementedError
