import pytest
from pydantic import ValidationError

from app.agent.config import load_agents

AGENT_TOML = """
[agents.personal]
model = "some/model"
prompt = "You are a test agent."
tools = {tools}
temperature = 0.4
"""


def write_config(tmp_path, text):
    path = tmp_path / "agents.toml"
    path.write_text(text)
    return path


def test_real_config_loads():
    agents = load_agents("app/agent/agents.toml")
    assert "personal" in agents


def test_valid_config_loads(tmp_path):
    path = write_config(tmp_path, AGENT_TOML.format(tools='["list_tasks", "add_task"]'))
    agents = load_agents(path)
    assert agents["personal"].tools == ["list_tasks", "add_task"]


def test_unknown_tool_fails(tmp_path):
    path = write_config(tmp_path, AGENT_TOML.format(tools='["add_tsk"]'))
    with pytest.raises(ValidationError, match="add_tsk"):
        load_agents(path)


def test_misspelled_key_fails(tmp_path):
    text = AGENT_TOML.format(tools="[]").replace("temperature", "temprature")
    path = write_config(tmp_path, text)
    with pytest.raises(ValidationError, match="temprature"):
        load_agents(path)
