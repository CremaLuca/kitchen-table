# Kitchen table

Self-hosted, multi-user, multi-currency expense tracker. Product behavior: [kitchen-table.md](kitchen-table.md), decisions: [PRODUCT_SPEC.md](PRODUCT_SPEC.md), build plan: [plans/1-starting-plan.md](plans/1-starting-plan.md).

Status: backend (domain, server, REST API, generated client) and the web UI (calendar, budget, statistics, accounts, search, settings, groups, admin) are implemented, including recurrence, groups, sharing with the owner filter, admin tools, optional email, web push notifications and offline use. Docker, a real PostgreSQL run and a manual device pass are the remaining checks, see [plans/4-next-plan.md](plans/4-next-plan.md).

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

## Email, push notifications and offline

- **Email** (optional): set `SMTP_HOST` (plus `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`). Invite links that carry an email address and password reset links are then also emailed. Links are always returned to the sender too, and a failing mail server never blocks the request. Users created without an email have a placeholder address and receive nothing.
- **Push** (optional): generate keys with `npx web-push generate-vapid-keys` and set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (and `VAPID_SUBJECT`, default `PUBLIC_URL`). Users turn it on per device in Settings. Events: a transaction added to a shared or group account (not to its author), a group invite for an existing user, a group budget limit crossed (not to the author) and a reminder the day before a repeating transaction. Without keys the same events still fill the notification list in Settings. Push needs HTTPS. Subscriptions the push service reports as gone are dropped automatically.
- **Offline**: a service worker caches the app shell and the data you read, so views stay readable without a connection. Creating or editing a transaction offline queues it in IndexedDB and replays it through `POST /api/v1/sync/transactions` when the connection returns. A queued edit to a group transaction that someone changed in the meantime wins only if it was made later (last write wins by `updatedAt`); on a personal transaction it is reported as a conflict and the stored version stays. Everything else (accounts, budgets, deleting) is read-only offline. Logging out clears the cached data and the queue.

The reminder job runs inside the app process (hourly), so run a single app instance.

## Backup and restore

All data lives in PostgreSQL; the app container is stateless. Keep `BETTER_AUTH_SECRET` with the backup: without it sessions and API keys stop working.

```sh
# backup (custom format, restorable with pg_restore)
docker compose exec -T db pg_dump -U kitchen_table -Fc kitchen_table > kitchen-table.dump

# restore into an empty database, then start the app (it applies any newer migrations)
docker compose stop app
docker compose exec -T db dropdb -U kitchen_table kitchen_table
docker compose exec -T db createdb -U kitchen_table kitchen_table
docker compose exec -T db pg_restore -U kitchen_table -d kitchen_table --no-owner < kitchen-table.dump
docker compose start app
```

Restore a dump taken from the same or an older version of the app. A CSV export (Settings) is a convenience copy of transactions, not a full backup.

## API stability

The REST API lives under `/api/v1`. Within v1 changes are additive: new routes, optional request fields and new response fields. Clients must ignore response fields they do not know. Removing or renaming a field, changing a type or tightening validation needs a new major path (`/api/v2`), with v1 kept for at least one release after v2 ships. [openapi.json](openapi.json) is the contract and `pnpm check` fails when it drifts from the code.

## Browser access and CORS

The API sends no CORS headers: the web app and the API share one origin, and cookie-authenticated writes are rejected when the `Origin` header does not match `PUBLIC_URL`. Scripts and servers use bearer API keys, which do not depend on CORS. Calling the API from another website in a browser is not supported; put such a client behind the same reverse proxy if you need it.

## Licenses

The project has no license file yet, so all rights are reserved until the owner picks one. Production dependencies are permissive (about 216 MIT, 21 ISC, 12 Apache-2.0, a few BSD) with two exceptions: `web-push` and `lightningcss` are MPL-2.0 (file-level copyleft, used unmodified), and the prebuilt `sharp` libvips binaries are LGPL-3.0-or-later (shipped as separate dynamic libraries). Re-check with `pnpm --filter @kitchen-table/web --filter @kitchen-table/server licenses list --prod` before publishing images.

## Use the API

Log in (`POST /api/auth/sign-in/username`), create a key with `POST /api/v1/api-keys`, then:

```sh
curl http://localhost:3000/api/v1/accounts -H 'Authorization: Bearer mm_...'
```

The OpenAPI document is committed as [openapi.json](openapi.json) and served at `/api/v1/openapi.json`. Amounts are integer strings in minor units plus a currency code; timestamps are ISO 8601 with offset; writes are `PUT` by client-generated UUID and need the last-read `updatedAt` to change an existing row.

## Develop

```sh
pnpm install
pnpm check            # lint, typecheck, tests (incl. web component tests), OpenAPI and DB schema drift checks
pnpm e2e              # builds the web app, then Playwright flows against a PGlite socket server
pnpm openapi:generate # after changing routes or schemas; commit openapi.json
pnpm db:generate      # after changing the Drizzle schema; commit packages/server/drizzle
pnpm db:drift         # fails when schema.ts needs a migration that was not generated
pnpm db:migrate       # needs DATABASE_URL
pnpm hooks:install    # optional pre-push hook that runs pnpm check
```

Server tests start one Postgres container per run (Testcontainers, needs Docker) with one database per test file. Set `TEST_DATABASE_URL` to use an existing server instead (needs rights to create databases); that is how locks, constraints and concurrent materialization are exercised on real PostgreSQL. Without either, they fall back to in-process PGlite. `packages/server/scripts/pglite-server.ts` serves PGlite over the Postgres protocol for running the app without Docker.

`pnpm e2e` needs a Chromium: run `pnpm exec playwright install chromium`, or set `PW_CHANNEL=msedge` (or `chrome`) to use an installed browser. It runs the flows on desktop, then re-opens every main view on a phone viewport, in dark mode and in Italian with an axe accessibility check (`e2e/views.spec.ts`). It is not part of `pnpm check` or the pre-push hook.

## Configuration

All through env vars: `DATABASE_URL`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `DEFAULT_LANGUAGE` (`en`|`it`), `ACCENT_COLOR` (`#rrggbb`, optional), `PUBLIC_URL`, `AUTH_BASE_URL`, `BETTER_AUTH_SECRET`, `SMTP_*`, `VAPID_*`, `GROUP_INVITE_SIGNUP`, `LOG_LEVEL`. See [docker-compose.yml](docker-compose.yml).
