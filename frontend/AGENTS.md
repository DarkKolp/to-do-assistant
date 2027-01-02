# Frontend

Next.js 16 (App Router), React 19 and TypeScript on Node 24, managed with `pnpm`. It will replace the
static page in `backend/app/static/`, which is still the app in use. Run every command from
`frontend/`.

## Commands

| When | Command |
|---|---|
| Install | `pnpm install --frozen-lockfile` |
| Browser for the tests, once | `pnpm exec playwright install --only-shell chromium` |
| Fast checks, after every change | `pnpm check` (Biome for lint and format, stale API types, then types) |
| Generate the API types, when `backend/openapi.json` changed | `pnpm types` |
| Fix what Biome can | `pnpm fix` |
| Tests, before calling anything done | `pnpm test` (builds first, then opens the browser) |
| Run the app | `pnpm dev`, on port 3000, with the API on 8001 |

Port 8000 and the folder `prumo-live/` belong to the live app: leave both alone.

## Where code goes

| File | Holds |
|---|---|
| `app/layout.tsx` | The frame of every page: language, title, global styles |
| `app/<route>/page.tsx` | One page |
| `app/today-*.ts(x)` | The parts of "Hoje": its tasks, routines and habits, and the field for a new task. `today-data.ts` also has `useLive`, the loading and the one save queue that every page uses |
| `app/plano/` | "Plano": the week, the month, and the routines and habits. Its `page.tsx` has the switch between them |
| `app/task-sheet.tsx`, `app/task-edit.tsx` | The sheets that create a task with every option, and that change or delete one |
| `app/messages.tsx` | What is being saved and what failed, at the foot of a page |
| `app/session.tsx` | The gate around every page: the login, then the tabs and `useAccount()` |
| `app/icons.tsx`, `app/ui.module.css` | The icons and the styles that several pages share |
| `app/api/[...path]/route.ts` | The proxy: passes `/api/...` to the API |
| `lib/api.ts`, `lib/auth.ts` | Calls to the API; the Supabase client, for the login |
| `lib/api-types.d.ts` | Generated: never edit it by hand |
| `app/globals.css` | The colours, as variables, and the base styles. Nothing about one component |
| `<name>.module.css` | The styles of one page or component, next to it |
| `vercel.json` | What Vercel publishes, and where it runs |
| `tests/` | Browser tests |

## Rules

- **Before writing Next.js code**, read the page about it in the docs of the installed version:
  `node_modules/next/dist/docs/`. It differs from older versions you may remember.
- Components run on the server by default. Add `"use client"` only to the small part that needs state
  or events.
- Rules and permissions live in the backend. The frontend shows data and sends requests: hiding a
  button is not access control.
- Text on the page is in Portuguese from Portugal. The code is in English.
- Every page works at phone width (375px) and on a desktop. Use the colour variables, which have a
  light and a dark value.
- A new package needs a yes in the contract. The React skill names some (`swr`, `better-all`): that
  is not a yes.
- TypeScript stays on 6 until the tools that read types support 7.

**API and login**
- The browser calls the API only through `/api/...`, with types that come from `lib/api-types.d.ts`.
- The proxy is a trust boundary: it passes a short list of headers each way and nothing else. A new
  header, method or content type needs a yes in the contract and a test.
- Never log a token, a header, a body or the API's address.

**Configuration**
- `API_URL` is the API's address, read only on the server. `pnpm dev` works without it; `pnpm build`
  and `pnpm start` stop.
- Anything in a `NEXT_PUBLIC_` variable is sent to the browser: never a secret.
- The real `.env.local` is off limits, to read or edit. When it needs a new value, ask Nuno to add it.

**Vercel**
- Only `main` is published. Every other branch is turned off in `vercel.json` and stays that way: a
  preview must never reach real data. The pattern is `**` because `*` skips names with a slash.
- On Vercel, `API_URL` exists only for production and only Nuno types it. A new value needs a redeploy.
- A request can take 300 s and carry 4.5 MB. The proxy stops before both.

## Tests

- Playwright opens the production build in Chromium, on its own port, with a fake API
  (`tests/fake-api.ts`) and fake Supabase answers: never a real account. Find things the way a person
  does: by role, label or text, not by CSS class.
- `tests/server.spec.ts` calls the proxy and the config directly, for what a running server cannot
  show. No other unit tests until there is logic worth one.
