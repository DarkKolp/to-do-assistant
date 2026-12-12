# Prumo

**Plan tomorrow tonight.** A personal planner for tasks, routines and a shared home
(shopping list, recipes, weekly menu), with an AI agent built into the site.

> *Prumo* is Portuguese for a plumb line; *ter prumo* means to be balanced and steady.
> The repository is still called `to-do-assistant`.

This is a learning project: the goal is to build a backend and an AI agent end to end,
and to understand every piece of it. It is a work in progress.

## Status

| | Phase | What it delivers |
|---|---|---|
| ✅ | API + Postgres | Tasks per day, tags, repeat by weekday, edit/delete one or following |
| ✅ | Planning page | Evening planning and today's view, served by the API |
| ✅ | Accounts and spaces | Login, a private "Personal" space and a shared "Home" space |
| ⏳ | Deploy | VPS, Docker Compose, HTTPS, CI/CD |
| ⏳ | Habits and dashboard | Daily habits with counts, performance rings, charts, in-app alerts |
| ⏳ | Home | Shopping list, recipes, weekly menu, "ingredient still to buy" alert |
| ⏳ | AI agent | Chat in the site; hand-written tool-calling loop first, then LangGraph, with evals |

## What works today

- Tasks belong to a day. Mark them done, or move them to tomorrow.
- Login with Supabase Auth (invite only). The API verifies the JWT with the project's
  public key.
- Every person has a private "Pessoal" space and can create shared spaces (such as
  "Casa") and add people by email from their profile. Tasks and tags belong to a space.
- Tags (many-to-many, unique per space).
- Repeat a task on chosen weekdays until a date. Each day gets its own copy, linked by a
  `series_id`, so each day has its own checkbox.
- Edit or delete with `scope=one` (this task) or `scope=following` (this one and the
  later ones in the same series).
- A plain HTML/CSS/JS page that talks to the API with `fetch`.

## Stack

- **Python 3.13**, managed with [uv](https://docs.astral.sh/uv/)
- **FastAPI** + **Pydantic**
- **SQLAlchemy 2** + **Alembic** migrations
- **PostgreSQL 17** in Docker Compose (development and tests)
- **pytest**, running against a real Postgres database
- Frontend: plain HTML, CSS and JavaScript, no build step

Planned: Supabase Postgres in production, OpenRouter for the LLMs (one config
entry per agent, each with its own model and tools), LangGraph, Langfuse for traces and
evals, a Hetzner VPS with Caddy, GitHub Actions.

## Getting started

You need [uv](https://docs.astral.sh/uv/) and Docker.

1. Create your `.env` from the example and fill in the values. `DATABASE_URL` must use
   the same user, password and database as the `POSTGRES_*` variables:

   ```bash
   cp .env.example .env
   ```

2. Start Postgres:

   ```bash
   docker compose up -d
   ```

3. Set up login. In a [Supabase](https://supabase.com) project: turn off new sign-ups,
   set the Site URL to `http://localhost:8000` and invite the users. Then put
   `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in `.env`. Keep sign-ups off: people
   are added to shared spaces by the email in their token.

4. Install the dependencies and create the tables:

   ```bash
   uv sync
   uv run alembic upgrade head
   ```

5. Run the app:

   ```bash
   uv run uvicorn app.main:app --reload
   ```

   - Page: <http://localhost:8000>
   - API docs: <http://localhost:8000/docs>

## Tests

```bash
uv run pytest
```

The tests need Postgres running (step 2). They use their own database, `<your db>_test`,
which is created automatically and rebuilt from the models on every run, so they never
touch your real data.

## API

Everything except `/health` and `/config` needs `Authorization: Bearer <token>`.
A space or task you are not a member of answers 404.

| Method | Path | What it does |
|---|---|---|
| `GET` | `/config` | Public settings the page needs to log in |
| `GET` | `/spaces` | Your spaces (creates your account on first use) |
| `POST` | `/spaces` | Create a shared space |
| `GET` / `POST` | `/spaces/{id}/members` | List members, or add one by email |
| `DELETE` | `/spaces/{id}/members/{user_id}` | Remove a member, or leave |
| `GET` | `/health` | Health check |
| `POST` | `/tasks` | Create a task in a space (`space_id`) for a day |
| `POST` | `/tasks/repeat` | Create one copy per chosen weekday until a date |
| `GET` | `/tasks?space_id=&day=` or `&start=&end=` | List tasks for a day or a date range (max 400 days) |
| `PATCH` | `/tasks/{id}?scope=one\|following` | Edit a task, or it and the later ones in its series |
| `DELETE` | `/tasks/{id}?scope=one\|following` | Delete a task, or it and the later ones in its series |
| `POST` | `/tasks/{id}/complete` | Mark as done |
| `POST` | `/tasks/{id}/move-to-tomorrow` | Move to the next day |
| `GET` | `/tags?space_id=` | List the tags of a space |
| `POST` | `/tags` | Create a tag (or return the existing one) |

## Project layout

```
app/
  main.py       endpoints (thin: validate, call the service, map errors to HTTP)
  auth.py       verifies the Supabase JWT (`current_user`)
  services.py   business rules and permissions; the AI agent will call these same functions
  models.py     SQLAlchemy models
  schemas.py    Pydantic request/response models
  config.py     settings from environment variables
  db.py         engine and one session per request
  static/       the web page
alembic/        database migrations
tests/          pytest suite (real Postgres, separate test database)
```

## Design notes

- **Rules live in one place.** Endpoints and, later, the AI agent call the same service
  functions. The agent never touches the database directly.
- **Repetition by copies.** Repeating a task creates one row per day instead of computing
  occurrences on the fly. Each day keeps its own "done" state, and `series_id` links the
  copies for "edit/delete following".
- **Tests on real Postgres.** No SQLite stand-in, so the tests exercise the same database
  the app uses.
- **Config from the environment.** No secrets in the code; `.env` stays out of git.
