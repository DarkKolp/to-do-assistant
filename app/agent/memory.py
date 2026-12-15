"""As memórias da pessoa em texto, para o system prompt do agente."""

from app import services


def memory_text(session, user) -> str:
    """As memórias de todos os espaços da pessoa, em Markdown, agrupadas por espaço.
    Devolve uma string vazia se não houver nenhuma."""
    lines = []
    for space in services.list_spaces(session, user.id):
        memories = services.list_memories(session, user.id, space.id)
        if not memories:
            continue
        lines.append(f"## {space.name}")
        for memory in memories:
            lines.append(f"- {memory.text}")
    return "\n".join(lines)
