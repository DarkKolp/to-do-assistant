# O que falta fazer

Cada fase demora cerca de 1 semana, com 6 a 10 horas. Um passo só se marca `[x]` depois de
feito **e** revisto. Uma fase fecha quando funciona e o Nuno responde às 3 perguntas dela.

## Fase 1 — Arranque

- [x] Criar o projeto com `uv init` (Python 3.13)
- [x] Instalar FastAPI e uvicorn; pytest e httpx como dependências de desenvolvimento
- [x] Endpoint `GET /health` em `app/main.py`
- [x] Arrancar com uvicorn e ver `/health` e `/docs`
- [x] Teste `tests/test_health.py` a passar
- [x] Primeiro commit
- [x] Responder às 3 perguntas:
  - Qual é a diferença entre o FastAPI e o uvicorn?
  - O que quer dizer cada parte de `app.main:app`?
  - Porque é que o teste passa sem o servidor estar a correr?

## Fase 2 — API de tarefas + Postgres

- [x] Postgres local em Docker (`compose.yaml` para desenvolvimento e testes)
- [x] Configuração por variáveis de ambiente (`DATABASE_URL`), com `.env` fora do git
  - [x] `.env` e `.env.example` com as variáveis do Postgres
  - [x] `DATABASE_URL` lida pela app (`app/config.py` + `tests/test_config.py`)
- [x] Modelos com SQLAlchemy: `Task` (título, dia, concluída), `Tag` (muitos-para-muitos com `task_tags`) e `PomodoroLog` (`app/models.py`)
- [x] Primeira migração com Alembic
- [x] Serviço de tarefas (criar, listar por dia, concluir, passar para amanhã), com testes que limpam a base no fim
- [x] Endpoints: criar, listar por dia, concluir, passar para amanhã
- [x] Testes dos endpoints contra o Postgres local (base separada `<nome>_test`)
- [x] Responder às 3 perguntas da fase 2

## Fase 3 — Página web + deploy (a partir daqui usa a app todos os dias)

- [ ] Página simples: planear à noite e ver o dia, a funcionar bem no telemóvel
- [ ] Login simples, para um só utilizador
- [ ] `Dockerfile` da api, com limite de tamanho para os logs do Docker
- [ ] VPS Hetzner: chaves SSH, utilizador sem privilégios de root, firewall, atualizações de segurança automáticas, alerta externo quando a api cai (confirmar preço e RAM)
- [ ] Domínio + caddy com HTTPS (confirmar preço do domínio)
- [ ] Supabase em Frankfurt com ligação direta ou pooler em modo *session* (confirmar IPv6, pausa de 7 dias e backups), mais um `pg_dump` semanal feito no VPS
- [ ] GitHub Actions: correr os testes, construir a imagem (no GitHub, não no VPS) e fazer deploy a cada push

## Fase 4 — Telegram + agente escrito à mão

- [ ] Bot do Telegram com webhook para a api (responde logo, corre o agente em segundo plano)
- [ ] Ciclo de *tool calling* com o SDK da Claude: adicionar, listar e concluir tarefas
- [ ] Tarefa vaga → o agente propõe o primeiro passo e uma estimativa
- [ ] Langfuse ligado: um trace por cada mensagem

## Fase 5 — LangGraph

- [ ] Reescrever o agente em LangGraph, com estado da conversa
- [ ] Confirmação com botões do Telegram antes de alterar tarefas
- [ ] Conjunto de mensagens reais e primeiras avaliações no Langfuse

## Fase 6 — Briefing e resumo (worker)

- [ ] Contentor `worker` com agendador
- [ ] Briefing da manhã por email (escolher o serviço de email)
- [ ] Resumo da noite no Telegram: passar para amanhã, dividir ou apagar o que ficou por fazer

## Fase 7 — Notificações push

- [ ] Web app instalável no telemóvel (manifest + service worker)
- [ ] Lembretes por web push

## Fase 8 — Calendário

- [ ] Escolher o calendário (Apple iCloud ou Google) e ligar o agente a ele

## Pendentes soltos

- [ ] `tests/test_config.py` precisa de um `.env` na máquina. No GitHub Actions (fase 3) não existe: definir `DATABASE_URL` como variável de ambiente no workflow, e dar ao job um Postgres (os testes da fase 2 criam a base `<nome>_test`).
- [ ] O pytest mostra um `StarletteDeprecationWarning` que sugere trocar `httpx` por `httpx2`. Rever quando atualizar as dependências.
