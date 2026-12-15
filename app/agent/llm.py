"""O cliente do LLM (OpenRouter) e o Langfuse, criados num só sítio.

O OpenRouter fala a mesma API que a OpenAI, por isso usa-se o SDK `openai` com
outro `base_url`. Quem regista as chamadas no Langfuse é o `CallbackHandler`, no
`router.py`. Não importar `langfuse.openai`: altera o pacote `openai` em toda a app e
cada chamada ficava registada a dobrar.
"""

from functools import lru_cache

from langfuse import Langfuse
from openai import OpenAI

from app.config import settings

OPENROUTER_URL = "https://openrouter.ai/api/v1"

# Sem chaves, o Langfuse fica desligado: tudo continua a funcionar, sem traces.
langfuse = Langfuse(
    public_key=settings.langfuse_public_key,
    secret_key=settings.langfuse_secret_key,
    base_url=settings.langfuse_base_url,
    tracing_enabled=bool(settings.langfuse_public_key and settings.langfuse_secret_key),
)


@lru_cache
def llm_client() -> OpenAI:
    """O cliente do OpenRouter. Criado no primeiro uso e reaproveitado depois."""
    return OpenAI(base_url=OPENROUTER_URL, api_key=settings.openrouter_api_key)
