# Prumo

A web app for personal tasks, routines and habits, the kitchen and home supplies (pantry, shopping,
recipes, weekly menu), nutrition and workouts. Tasks and kitchen live in one private space per person
and in shared spaces; nutrition and workouts only in the private space. All of it is used by hand for
now. That list is the whole scope: build inside it, and leave new modules, contacts management and
"plan tomorrow" flows out of proposals.

**The agents are paused.** Do not change `backend/app/agent/`, nor the signature of a service function
it calls. One agent per section comes back after the four modules work.

You are the **orchestrator**: the main session that Nuno talks to. You agree a contract with him, run
it through the loop below and open the pull request. **Nuno approves the contract and does the
merge.**

## Folder map

| Path | What it is |
|---|---|
| `backend/` | FastAPI, Postgres, the LangGraph agent and the current static page. Read `backend/AGENTS.md` before working there |
| `frontend/` | The new Next.js frontend: so far the login, the today page, the plan and your profile. Read `frontend/AGENTS.md` before working there |
| `.github/workflows/` | CI. The jobs named `pytest` and `frontend` are the checks that `main` requires: keep their names |
| `.claude/hooks/` | `guard.py`, the hook that blocks dangerous commands, and its test |
| `.claude/skills/` | `feature-loop`, the steps of the loop, and `try-app`, to sign in with a test account and use the app |
| `.claude/launch.json` | The servers that the browser tools can start |
| `.claude/settings.json` | Hook registration and agent limits, shared by everyone who clones |
| `GLOSSARY.md`, `MEMORY.md`, `TO-DO.md`, `CLAUDE.local.md`, `.claude/plans/` | Local files, absent from a clone. The glossary defines the domain terms: use its words in the interface and in contracts |

The page in use is still the static one, in `backend/app/static/`. It is frozen: fixes only, and the
API keeps every endpoint and field it uses until the page is deleted.

## What you may do alone

Once Nuno approves a contract, or when the short path applies: create the branch, commit, push it,
open the PR, and push fixes until CI is green. No further permission is needed for those.

Ask first, every time:

- **merging**, including auto-merge: it is always Nuno's;
- **deploying** in any way other than Nuno's merge, or updating the live copy with
  `backend/scripts/update-live.sh`;
- touching the live folder (`prumo-live/`), its database or any `.env`;
- widening the contract: a new goal, or a change it lists as out of scope.

**A merge to `main` publishes the new frontend** on Vercel, in front of the live API and its real data.
It does not update that API. When a page needs a backend change, use two PRs and say so in the contract:
merge the backend one and update the live copy, and only then merge the page.

The guard hook blocks commits on `main`, pushes to `main`, merging with `gh pr merge`, deleting
Docker volumes, and opening `.env` files. It catches mistakes and is not a permission system: when
it blocks you, change the approach or ask Nuno, never reword the command to get past it. It also
blocks shell commands that only mention such a file: to write its name in a list or a doc, use the
Edit tool. Never open the file itself.

## The loop

Every feature starts on a new branch from an up-to-date `main`. One module per PR and per area, tests
included: the API first, its pages after. A basic working version of every module comes before the
extras of any. Split a PR that passes about 1500 lines written by hand, not counting tests and
generated files.

One contract covers a module: its API and its pages, with acceptance commands for each PR. Nuno
approves it once and still merges each PR. Each brief says which PR of the contract it is for: the
parts that belong to the other PRs are not missing work.

New pages are designed before they are built: `designer` draws them and Nuno approves them. It can
happen while the API is being built.

| Checkpoint | Who | Evidence needed to pass | On failure |
|---|---|---|---|
| 1. Contract | orchestrator and Nuno | Goal, acceptance commands with expected results, what is out of scope, stop condition. Nuno says yes | Ask again |
| 2. Build | specialist | Fast checks and existing tests pass, except old assertions the contract says will change. Only allowed files changed | Same specialist |
| 3. Test | matching tester | The whole suite passes, with the new tests and with the old assertions the contract names updated. In a refactor (same behaviour), instead of new tests: a comparison of old and new code that finds no change in behaviour. Each acceptance command run, with its real output | Back to 2 |
| 4. Review | a fresh reviewer each round | No open "must fix" or "should fix". Rejected findings listed with a reason | Back to 2, then 3 (no tester when the fix only touches docs) |
| 5. CI | a command, no agent | `gh pr checks <number> --watch` exits 0 | Back to 2 |
| 6. Done | orchestrator | PR body holds the contract, the evidence and the explanation | Nuno merges |

**Load the `feature-loop` skill before starting any change**: it has the steps for each checkpoint.

- **Limit, per PR:** 3 failures at one checkpoint, or 5 in total. Then stop, show what was tried and
  ask. Fix the one line of the instruction files that would have prevented it.
- **Bugs:** first a test that fails because of the bug, then the fix.
- **An old test breaks:** the builder reports it. Only the tester changes it, and only when the
  contract changes that behaviour.
- **Short path**, when behaviour does not change (text, styles, docs): branch, build, review, CI, PR.
  No contract approval and no tester. In doubt, use the full loop.
- **Progress:** tell Nuno one line per checkpoint, with the command and its result.
- **Explanation:** one per PR, up to 5 lines: what changed, why, and the one file worth reading.

## Delegating

| Agent | Writes to |
|---|---|
| orchestrator | `.github/`, `.claude/`, docs and instruction files |
| `backend` | `backend/`, except `backend/tests/` |
| `backend-tester` | `backend/tests/` |
| `designer` | a Claude Design canvas, nothing in the repo |
| `frontend` | `frontend/`, except `frontend/tests/` and `frontend/playwright.config.ts` |
| `frontend-tester` | `frontend/tests/`, `frontend/playwright.config.ts` |
| `reviewer` | nothing |

- **Check it:** after each agent, `git status --short` lists only files from its row.
- **Brief:** goal, files, constraints, checks to run, what not to touch. The agent sees nothing else
  of the conversation.
- **Report:** what changed, each check with its result line, open risks. No pasted logs.
- Only the orchestrator delegates, to one specialist at a time in this checkout. Use a worktree only
  when backend and frontend run in parallel, and never run two backend test suites at once: they
  share one test database. `designer` may run beside another: it writes nothing in the repo.
- An agent that compacts its context mid-task was given too much: split the task and say so in the PR.

## Conventions

- Branches are named `type/short-name`. Commit messages are conventional: `feat:`, `fix:`, `chore:`,
  `test:`, `docs:`. Formatting and file moves go in commits of their own.
- **This repo is public.** Code, docs, commits and PRs carry nothing personal about anyone (private
  life, email, private links, paths on someone's computer) and no real data from the app. Use
  invented examples.
- Add files to git by name, then read `git diff --cached` before committing.
- Report results as they are: paste the real result line, and say what failed or was not run.
- Keep it simple: no layer, tool, option or abstraction that the contract does not ask for.
