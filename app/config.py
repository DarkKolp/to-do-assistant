from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    database_url: str
    # Projeto Supabase, usado só para o login. Sem estes dois, a API responde 503.
    supabase_url: str | None = None
    supabase_publishable_key: str | None = None
    # Chave do OpenRouter, para o agente. Opcional para os testes e o CI correrem sem ela.
    openrouter_api_key: str | None = None
    # Langfuse Cloud (traces do agente). Sem as chaves, os traces ficam desligados.
    langfuse_public_key: str | None = None
    langfuse_secret_key: str | None = None
    langfuse_base_url: str = "https://cloud.langfuse.com"
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


settings = Settings()
