"""O ciclo do agente e as ferramentas, sem chamar o modelo verdadeiro.

O `FakeModel` faz de OpenRouter: devolve respostas escritas à mão, por ordem, e
guarda o que recebeu, para os testes verem o que o ciclo lhe mandou.
"""

import json
import uuid
from datetime import date
from types import SimpleNamespace

import pytest

from app import services
from app.agent import loop, tools
from app.agent.config import AgentConfig

TODAY = date.today().isoformat()


def text(content):
    """Uma resposta do modelo só com texto (a resposta final)."""
    return SimpleNamespace(content=content, tool_calls=None)


def asks(*calls):
    """Uma resposta do modelo a pedir ferramentas: asks(("add_task", {...}), ...)."""
    tool_calls = [
        SimpleNamespace(
            id=f"call_{i}",
            function=SimpleNamespace(name=name, arguments=json.dumps(args)),
        )
        for i, (name, args) in enumerate(calls)
    ]
    message = SimpleNamespace(content=None, tool_calls=tool_calls)
    message.model_dump = lambda exclude_none=True: {
        "role": "assistant",
        "tool_calls": [
            {"id": c.id, "type": "function", "function": vars(c.function)} for c in tool_calls
        ],
    }
    return message


class FakeModel:
    def __init__(self, *replies):
        self.replies = list(replies)
        self.requests = []
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self.create))

    def create(self, **request):
        # Copia a conversa: o ciclo continua a acrescentar-lhe mensagens depois.
        self.requests.append({**request, "messages": list(request["messages"])})
        return SimpleNamespace(choices=[SimpleNamespace(message=self.replies.pop(0))])

    def tool_results(self, request=1):
        """Os resultados das ferramentas que o modelo recebeu no pedido n.º `request`."""
        messages = self.requests[request]["messages"]
        return [json.loads(m["content"]) for m in messages if m.get("role") == "tool"]


@pytest.fixture
def agent():
    return AgentConfig(
        model="test/model", prompt="You are a test.", tools=list(tools.TOOLS), temperature=0
    )


def use(monkeypatch, model):
    monkeypatch.setattr(loop, "llm_client", lambda: model)
    return model


def test_plain_answer_is_returned(monkeypatch, agent, alice, session):
    model = use(monkeypatch, FakeModel(text("Olá!")))
    reply = loop.run_agent(agent, [{"role": "user", "content": "Olá"}], alice, session)
    assert reply == "Olá!"
    system = model.requests[0]["messages"][0]["content"]
    assert f"Today is: {TODAY}" in system
    assert "Pessoal (personal)" in system


def test_tool_call_runs_the_service_and_the_model_sees_the_result(
    monkeypatch, agent, alice, session, space_id
):
    model = use(
        monkeypatch,
        FakeModel(
            asks(("add_task", {"space": "pessoal", "day": TODAY, "title": "Comprar pilhas"})),
            text("Feito."),
        ),
    )
    reply = loop.run_agent(agent, [{"role": "user", "content": "..."}], alice, session)

    assert reply == "Feito."
    tasks = services.list_tasks_by_day(session, alice.id, space_id, date.today())
    assert [task.title for task in tasks] == ["Comprar pilhas"]
    assert model.tool_results() == [
        {"id": tasks[0].id, "title": "Comprar pilhas", "day": TODAY, "time": None}
    ]
    # Na 2.ª volta, o pedido do modelo vem antes do resultado, ligado pelo mesmo id.
    second = model.requests[1]["messages"]
    assert second[-2]["tool_calls"][0]["id"] == second[-1]["tool_call_id"] == "call_0"


def test_only_the_agent_tools_are_offered_and_allowed(monkeypatch, alice, session):
    agent = AgentConfig(model="m", prompt="p", tools=["list_tasks"], temperature=0)
    model = use(
        monkeypatch,
        FakeModel(asks(("add_task", {"space": "Pessoal", "day": TODAY, "title": "x"})), text("ok")),
    )
    loop.run_agent(agent, [{"role": "user", "content": "..."}], alice, session)

    offered = [schema["function"]["name"] for schema in model.requests[0]["tools"]]
    assert offered == ["list_tasks"]
    assert model.tool_results() == [{"error": "Tool 'add_task' is not available."}]


@pytest.mark.parametrize(
    "args, error",
    [
        ({"space": "casinha", "day": TODAY}, "Unknown space 'casinha'. Available: Pessoal"),
        ({"space": "Pessoal", "day": "amanhã"}, "Invalid isoformat string: 'amanhã'"),
        ({"space": "Pessoal"}, "missing 1 required positional argument: 'day'"),
    ],
)
def test_tool_errors_go_back_to_the_model(monkeypatch, agent, alice, session, args, error):
    model = use(monkeypatch, FakeModel(asks(("list_tasks", args)), text("Desculpa.")))
    assert loop.run_agent(agent, [{"role": "user", "content": "..."}], alice, session) == "Desculpa."
    assert error in model.tool_results()[0]["error"]


def test_someone_elses_task_is_not_found(monkeypatch, agent, alice, session):
    bob = services.ensure_user(session, uuid.uuid4(), "bob@example.com")
    bob_space = services.list_spaces(session, bob.id)[0].id
    bob_task = services.create_task(session, bob.id, bob_space, "Do Bob", date.today())

    model = use(monkeypatch, FakeModel(asks(("complete_task", {"task_id": bob_task.id})), text("?")))
    loop.run_agent(agent, [{"role": "user", "content": "..."}], alice, session)

    assert model.tool_results() == [{"error": "Not found."}]
    session.refresh(bob_task)
    assert bob_task.done is False


def test_gives_up_after_max_rounds(monkeypatch, agent, alice, session):
    endless = [asks(("list_tasks", {"space": "Pessoal", "day": TODAY}))] * loop.MAX_ROUNDS
    model = use(monkeypatch, FakeModel(*endless))
    reply = loop.run_agent(agent, [{"role": "user", "content": "..."}], alice, session)
    assert reply == loop.GAVE_UP
    assert len(model.requests) == loop.MAX_ROUNDS


def test_add_task_with_time(alice, session):
    task = tools.add_task(session, alice, "Pessoal", TODAY, "Deixar o carro a lavar", time="9:00")
    assert task["time"] == "09:00"
    assert tools.list_tasks(session, alice, "Pessoal", TODAY)[0]["time"] == "09:00"
    with pytest.raises(ValueError):
        tools.add_task(session, alice, "Pessoal", TODAY, "x", time="às 9h")


def test_time_is_offered_but_optional():
    add_task = next(s for s in tools.TOOL_SCHEMAS if s["function"]["name"] == "add_task")
    parameters = add_task["function"]["parameters"]
    assert "time" in parameters["properties"]
    assert "time" not in parameters["required"]


def test_list_and_complete_tools(alice, session, space_id):
    task = services.create_task(session, alice.id, space_id, "Ler", date.today())
    assert tools.list_tasks(session, alice, "Pessoal", TODAY) == [
        {"id": task.id, "title": "Ler", "done": False, "time": None}
    ]
    assert tools.complete_task(session, alice, task.id)["done"] is True
    with pytest.raises(ValueError, match="not found"):
        tools.complete_task(session, alice, 999_999)
