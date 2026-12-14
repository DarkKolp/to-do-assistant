import tomllib
from pydantic import BaseModel, ConfigDict, field_validator

KNOWN_TOOLS = {"list_tasks", "add_task", "complete_task"}
    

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
    with open(path, "rb") as f:
        data = tomllib.load(f)
        agents = {}
        for name, raw in data["agents"].items():
            agents[name] = AgentConfig.model_validate(raw)
    return agents