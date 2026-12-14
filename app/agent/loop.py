"""O ciclo do agente (tool calling), escrito à mão.

O endpoint `/agent/{name}/messages` chama `run_agent` e devolve o texto que ela
devolver. O ciclo, em cada volta:

1. envia a conversa ao modelo, com a descrição das ferramentas que este agente pode usar;
2. se o modelo responde com texto, acabou: esse texto é a resposta;
3. se pede ferramentas (`tool_calls`), o código corre-as e junta cada resultado à
   conversa como uma mensagem `tool`; depois volta ao passo 1.
"""

import json
from datetime import date

from sqlalchemy.orm import Session

from app import services
from app.agent.config import AgentConfig
from app.agent.llm import langfuse, llm_client
from app.agent.tools import TOOL_SCHEMAS, TOOLS
from app.models import User

# Limite de voltas: um modelo confuso podia ficar a chamar ferramentas para sempre,
# e cada volta é uma chamada paga.
MAX_ROUNDS = 5
GAVE_UP = "Não consegui terminar este pedido. Tenta dizê-lo de outra forma."


def run_agent(
    agent: AgentConfig, messages: list[dict], user: User, session: Session
) -> str:
    """Responde à conversa e devolve o texto final do agente.

    - `agent`: a config do agente (modelo, prompt, ferramentas, temperatura).
    - `messages`: a conversa até agora, já validada, no formato da API:
      [{"role": "user" | "assistant", "content": "..."}]. A última é da pessoa.
    - `user` e `session`: quem fala e a sessão da base, para as ferramentas
      chamarem os serviços (`app.services`) com `user.id`.
    """
    user_spaces = services.list_spaces(session, user.id)
    spaces_text = ", ".join(f"{space.name} ({space.kind})" for space in user_spaces)
    system = (
        f"{agent.prompt}\n\n"
        f"Today is: {date.today().isoformat()}\n"
        f"The user's spaces: {spaces_text}"
    )
    conversation = [{"role": "system", "content": system}] + messages

    # O modelo só fica a saber das ferramentas que a config dá a este agente.
    tools = [schema for schema in TOOL_SCHEMAS if schema["function"]["name"] in agent.tools]
    options = {"tools": tools} if tools else {}

    for _ in range(MAX_ROUNDS):
        response = llm_client().chat.completions.create(
            model=agent.model,
            temperature=agent.temperature,
            messages=conversation,
            **options,
        )
        message = response.choices[0].message
        if not message.tool_calls:
            return message.content or GAVE_UP

        # A mensagem do modelo (com os pedidos) entra na conversa antes dos resultados:
        # a API exige que cada mensagem `tool` responda a um pedido que ficou para trás.
        conversation.append(message.model_dump(exclude_none=True))
        for call in message.tool_calls:
            result = run_tool(agent, call.function.name, call.function.arguments, user, session)
            conversation.append(
                {
                    "role": "tool",
                    "tool_call_id": call.id,
                    "content": json.dumps(result, ensure_ascii=False),
                }
            )
    return GAVE_UP


def run_tool(agent: AgentConfig, name: str, arguments: str, user: User, session: Session):
    """Corre uma ferramenta pedida pelo modelo e devolve o resultado.

    Os erros não rebentam o pedido: voltam ao modelo como {"error": ...}, para ele
    poder corrigir (outro espaço, o id certo) ou explicar à pessoa o que falhou.
    """
    with langfuse.start_as_current_observation(
        name=name, as_type="tool", input=arguments
    ) as span:
        # O que o modelo escreve não é de confiança: o nome também se confirma.
        if name not in agent.tools:
            result = {"error": f"Tool '{name}' is not available."}
        else:
            try:
                args = json.loads(arguments or "{}")
                result = TOOLS[name](session, user, **args)
            except services.NotMemberError:
                # Igual à API: quem não é membro nem fica a saber que aquilo existe.
                result = {"error": "Not found."}
            except (ValueError, TypeError) as error:
                # ValueError: espaço ou dia inválido, tarefa que não existe, JSON partido.
                # TypeError: argumentos a mais ou a menos.
                result = {"error": str(error)}
        span.update(output=result)
    return result
