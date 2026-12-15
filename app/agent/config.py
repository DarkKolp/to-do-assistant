import tomllib
from pathlib import Path

from pydantic import BaseModel, ConfigDict, field_validator

KNOWN_TOOLS = {"list_tasks", "add_task", "complete_task", "save_memory", "add_shopping_items"}
    

class AgentConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model: str
    prompt: str
    tools: list[str]
    temperature: float
    
    @field_validator("tools")
    @classmethod
    def check_tools(cls, value):
        for name in value:
            if name not in KNOWN_TOOLS:
                raise ValueError(f"Tool not listed: {name}")
        return value
    
def load_agents(path) -> dict[str, AgentConfig]:
    """Lê os agentes do .toml e o prompt de cada um de prompts/<nome>.md, na mesma pasta."""
    prompts = Path(path).parent / "prompts"
    with open(path, "rb") as f:
        data = tomllib.load(f)
        agents = {}
        for name, raw in data["agents"].items():
            raw["prompt"] = (prompts / f"{name}.md").read_text(encoding="utf-8")
            agents[name] = AgentConfig.model_validate(raw)
    return agents