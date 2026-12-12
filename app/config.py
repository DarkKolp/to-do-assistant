from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    database_url: str
    # Projeto Supabase, usado só para o login. Sem estes dois, a API responde 503.
    supabase_url: str | None = None
    supabase_publishable_key: str | None = None
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


settings = Settings()
