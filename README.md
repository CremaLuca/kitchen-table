# Kitchen table

Self-hosted, multi-user, multi-currency expense tracker. Product behavior: [kitchen-table.md](kitchen-table.md), decisions: [PRODUCT_SPEC.md](PRODUCT_SPEC.md), build plan: [plans/1-starting-plan.md](plans/1-starting-plan.md).

Status: backend (domain, server, REST API, generated client) and the v1 web UI (calendar, budget, statistics, accounts, search, settings, admin) are implemented. Recurrence, groups, sharing (with the owner filter) and the admin tools (reset links, user deletion) are implemented. Notifications and offline sync are not.

## Layout

| Path                  | Role                                                                 |
| --------------------- | -------------------------------------------------------------------- |
| `packages/domain`     | Pure TypeScript rules: money, conversion, balances, budgets, ...     |
| `packages/server`     | Drizzle schema, services, Better Auth, Hono REST API                 |
| `packages/api-client` | Typed client generated from `openapi.json`                           |
| `apps/web`            | Next.js UI (client-rendered, PWA manifest); mounts the Hono app at `/api` |

Lint rules enforce the imports between these layers.

## Run with Docker

```sh
docker compose up --build
```

Edit the env vars in [docker-compose.yml](docker-compose.yml) first (admin password, `BETTER_AUTH_SECRET`, `PUBLIC_URL`). Migrations and the admin user are created at startup.

The app speaks plain HTTP. PWA install, offline mode and push notifications need HTTPS (localhost excepted), so put a reverse proxy with TLS in front of it.

## Use the API

Log in (`POST /api/auth/sign-in/username`), create a key with `POST /api/v1/api-keys`, then:

```sh
curl http://localhost:3000/api/v1/accounts -H 'Authorization: Bearer mm_...'
```

The OpenAPI document is committed as [openapi.json](openapi.json) and served at `/api/v1/openapi.json`. Amounts are integer strings in minor units plus a currency code; timestamps are ISO 8601 with offset; writes are `PUT` by client-generated UUID and need the last-read `updatedAt` to change an existing row.

## Develop

```sh
pnpm install
pnpm check            # lint, typecheck, tests (incl. web component tests), OpenAPI drift check
pnpm e2e              # builds the web app, then Playwright flows against a PGlite socket server
pnpm openapi:generate # after changing routes or schemas; commit openapi.json
pnpm db:generate      # after changing the Drizzle schema; commit packages/server/drizzle
pnpm db:migrate       # needs DATABASE_URL
pnpm hooks:install    # optional pre-push hook that runs pnpm check
```

Server tests start one Postgres container per run (Testcontainers, needs Docker) with one database per test file. Set `TEST_DATABASE_URL` to use an existing server instead. Without either, they fall back to in-process PGlite. `packages/server/scripts/pglite-server.ts` serves PGlite over the Postgres protocol for running the app without Docker.

`pnpm e2e` needs a Chromium: run `pnpm exec playwright install chromium`, or set `PW_CHANNEL=msedge` (or `chrome`) to use an installed browser. It is not part of `pnpm check` or the pre-push hook.

## Configuration

All through env vars: `DATABASE_URL`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `DEFAULT_LANGUAGE` (`en`|`it`), `PUBLIC_URL`, `AUTH_BASE_URL`, `BETTER_AUTH_SECRET`, `SMTP_*`, `LOG_LEVEL`. See [docker-compose.yml](docker-compose.yml).
