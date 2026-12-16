"""O modelo falso dos testes do agente. O grafo, as ferramentas e a base são os verdadeiros:
só se troca o que sai do nosso código, que é a chamada ao OpenRouter."""

import uuid

from langchain_core.messages import AIMessage


def asks(*calls):
    """Uma resposta a pedir ferramentas: asks(("add_task", {...}), ...)."""
    return AIMessage(
        "",
        tool_calls=[{"name": name, "args": args, "id": uuid.uuid4().hex} for name, args in calls],
    )


class FakeModel:
    """Dá as respostas escritas no teste, por ordem: texto, asks(...) ou um erro para lançar.
    Guarda o que recebeu em `received`, uma lista de mensagens por chamada."""

    def __init__(self, *replies):
        self.replies = list(replies)
        self.received = []

    def bind_tools(self, allowed):
        self.tool_names = [tool.name for tool in allowed]
        return self

    def invoke(self, messages):
        self.received.append(messages)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return AIMessage(reply) if isinstance(reply, str) else reply

    @property
    def system(self):
        """O system prompt da última chamada."""
        return self.received[-1][0][1]

    @property
    def history(self):
        """A conversa que o modelo recebeu na última chamada, sem o system prompt."""
        return [message.content for message in self.received[-1][1:]]
