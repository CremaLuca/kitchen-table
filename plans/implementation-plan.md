# Plan: Backend-first implementation of the expense tracker

Spec: [expense-tracker.md](../expense-tracker.md), decisions: [PRODUCT_SPEC.md](../PRODUCT_SPEC.md).

Build the backend as TypeScript packages in a pnpm workspace, with no Next.js dependency in the core. The Next.js app is a thin UI that reaches the backend only through the public REST API, via a typed client generated from the OpenAPI spec. Backend first, UI later.

## Stack

- pnpm monorepo, TypeScript strict
- Hono + zod-openapi for the REST API, Drizzle ORM + drizzle-kit, PostgreSQL
- Better Auth (username + password, sessions for web, API keys as per-user tokens)
- Next.js, Tailwind, shadcn/ui, TanStack Query, next-intl
- Vitest, Testcontainers Postgres, Playwright
- Self-hosted Gitea, no CI/CD, no registry: clone and build on the deploy server

## Layer layout

| Package | Contents | May import |
|---|---|---|
| `packages/domain` | Pure TypeScript with no IO: money, rules, calculations | nothing |
| `packages/server` | Drizzle schema, services, Better Auth, Hono app, env config | `domain` |
| `packages/api-client` | Types and client generated from OpenAPI | nothing |
| `apps/web` | Next.js UI | `api-client` only |

- Only server import in `apps/web`: catch-all route `app/api/[[...route]]/route.ts` mounting the Hono app (standard Request/Response), plus a startup hook running migrations.
- Lint rules (`eslint-plugin-boundaries` or `no-restricted-imports`) enforce the table above; that one route is the single exception.
- Server-rendered pages call the same API with the request cookies forwarded.
- Better Auth is mounted inside the same Hono app (`/api/auth/*`), so the catch-all route stays the only server route. All other routes live under `/api/v1`.
- `domain` and `server` are private workspace packages (`"private": true`): no build or publish step, consumed through workspace imports.

## Steps

### Phase 0: scaffold (blocks everything else)
1. pnpm workspace, strict shared TS base config, ESLint with boundary rules, Prettier, Vitest.
2. Multi-stage `Dockerfile` (Next.js `output: standalone`) and an example `docker-compose.yml` with env vars only, including a Postgres and app healthcheck. Prove early, with a stub Hono route in the catch-all (`runtime = "nodejs"`), that the standalone build resolves workspace packages (`transpilePackages`, `outputFileTracingRoot`).
3. Scripts `pnpm check` (lint, typecheck, test, OpenAPI drift check) and `pnpm db:migrate`. Optional local git pre-push hook running `pnpm check`.

Exit: `pnpm check` is green on an empty skeleton and the Docker image starts and answers the stub route.

### Phase 1: `domain` package (parallel with Phase 2 steps 11-13)
Rule: `domain` does all aggregation and classification on in-memory rows. The server loads the rows for the requested range and passes them in (data is small: at most 5 users). Revisit with SQL aggregates only if measured slow.

4. Money: integer minor units, per-currency precision (bigint), parse/format, rounding.
5. Conversion: rate and destination amount computed from each other; destination amount is the stored value.
6. Time: timezone-aware day bucketing; calendar week-grid builder (configurable first day, 6 rows).
7. Balances: one function defines each transaction type's signed effect per account and currency (transfer: -amount-fee at source, +amount at destination; conversion: two currencies on one account). Current vs projected balance up to a date; per-currency daily earning/expense sums.
8. Budgets: bar status (green below budget, orange up to budget x 1.3333, red above), sub-category amount <= parent, future days excluded.
9. Search query parser producing a typed AST (name, note, tag, type, account, category, amount, date, currency); recurrence generator with last-day-of-month clamping.
10. Unit tests for all of the above, no database. Property tests (`fast-check`) for money and conversion round trips.

Exit: all domain tests green; no IO imports in the package.

### Phase 2: server base (depends on Phase 0)

Decisions to lock before step 12 (they change the schema):
- Custom currencies are per owner, seeded from an ISO list with precision; precision is immutable once any transaction uses the currency.
- User-initiated deletes are hard deletes (an account delete removes its transactions). `deleted_at` is only a sync tombstone, added when v3 starts; until then rows are not soft-deleted.
- Balances are computed from transactions (never stored), with an index on (account, currency, datetime).

11. Zod-validated env config: database URL, initial admin, default language, public URL, SMTP, log level, `BETTER_AUTH_SECRET`, auth base URL. Pino logging honoring log level.
12. Drizzle schema and migrations; Testcontainers Postgres harness (one container per run, one database per test file). Tables: users (Better Auth tables: user, session, account, apikey), user_settings (timezone, first weekday, colors, language), default_settings, groups, memberships, accounts, currencies, categories, tags, transactions, repetitions, budgets, shares, notifications, push subscriptions.
13. Schema rules:
    - `transactions` single table with type discriminator: expense, earning, transfer, conversion, adjustment
    - per-type columns enforced with `CHECK` constraints: transfer has same currency on both sides, conversion has source and destination currency and amount, adjustment has no category
    - "Fees" is a system category, not editable or deletable by the owner
    - money columns `numeric(38,0)` in minor units; strings in the API
    - polymorphic owner (user or group) from day one
    - `updated_at` on every row; client-generable UUID ids
    - unique `(repetition_id, occurrence_date)` so lazy materialization is idempotent and race-safe
14. Auth: Better Auth username + password; admin created from env vars at startup (idempotent); one-time invite links (not bound to an email when none is given); API keys as tokens, hashed at rest, with create and revoke endpoints. Migrations run at startup under a Postgres advisory lock.
15. Authorization: one central `can(actor, action, resource)` plus a scoping helper returning the visible owner ids or an SQL predicate for list queries (own, groups, shares); designed for groups and shares even though they are out of scope now. Services never check permissions ad hoc. (depends on 12 and 14)

Exit: harness green, admin can log in, API key authenticates, authz unit tests green.

### Phase 3: v1 API (depends on Phases 1 and 2)
API conventions (apply to every route):
- Prefix `/api/v1`; API key in `Authorization: Bearer`.
- Error shape `{ code, message, details? }`; cursor pagination for transactions and search.
- `PUT` upsert by client-generated UUID for idempotency; optimistic concurrency on `updated_at`.
- ISO 8601 timestamps with offset; amounts as minor-unit strings plus currency code.
- Translated default categories and currency seeds live in a server-side i18n module (en, it), separate from next-intl.

16. Services and REST routes in dependency order, zod schema as single source for validation and OpenAPI. Regenerate and commit `openapi.json` after each item:
    1. currencies, categories (seeded per owner with translated defaults)
    2. accounts (initial balance recorded as balance adjustment)
    3. transactions, all five types
    4. balances (current and projected)
    5. monthly calendar aggregate
    6. budgets with status
    7. statistics with currency parameter
    8. search (parser AST translated to SQL filters), CSV export
    9. per-user settings, API keys
    10. admin user and default-settings management, health endpoint (`/api/v1/health`)
17. Generate the `api-client` package (`openapi-typescript` + `openapi-fetch`) from `openapi.json`. `pnpm check` regenerates the spec and fails on a diff with the committed one.
18. Contract tests over HTTP against Testcontainers Postgres, including a permission matrix: every route denied for another user.

Exit: contract tests green; UI can start from the generated client.

### Phase 4: web UI (depends on step 17)
19. App shell with tabs, login, calendar view, add-transaction modal; then budget, statistics, accounts views. next-intl (en, it), light/dark. Playwright e2e for main flows.

### Phase 5: later
- v2: groups, sharing, recurrence materialization, notifications (web-push, VAPID keys from env)
- v3: offline sync (Dexie)

## Relevant files (to be created)
- `pnpm-workspace.yaml`, root `package.json`, `tsconfig.base.json`, `eslint.config.mjs`
- `packages/domain/src/`: money, conversion, time, balance, budget, search, recurrence
- `packages/server/src/`: config, db schema and migrations, auth, authz, services, routes, openapi, i18n defaults, health
- `packages/api-client/`: generated output
- `apps/web/app/api/[[...route]]/route.ts`, `apps/web/instrumentation.ts`
- `Dockerfile`, `docker-compose.yml`

## Verification
1. `pnpm check` passes on a clean checkout.
2. Domain unit tests cover: last-day-of-month clamping, 133.33% bar boundaries, conversion round trips with 0 and 10 decimal currencies, timezone day boundaries.
3. Contract tests cover: all five transaction types, account deletion removing its transactions, permission denial across users.
4. `docker compose up --build` starts app and DB, runs migrations, creates the admin from env vars; `curl` with a token returns data.
5. Lint boundary check fails if `apps/web` imports `server` or `domain` outside the one allowed route (negative test included).
6. API keys are stored hashed; a revoked key is rejected.

## Decisions
- `domain` (pure) split from `server` (IO) so rules are testable without a database.
- `domain` and `server` stay internal to the repo (private packages, never published).
- Phase 3 follows the dependency order listed; the UI starts only after step 17 is done.
- Assumed defaults:
  - API amounts are integer minor-unit strings plus currency code.
  - A transfer is one row with destination account and fee; deleting an account also deletes its transfers and changes the other account's balance (open question in the spec).
- In scope now: backend and infrastructure. Out of scope: UI, groups, sharing, recurrence, notifications, offline sync.

## Risks
- Next.js standalone build may not resolve workspace packages: proven in Phase 0.
- Better Auth plugin compatibility (username, API key) with Hono and Drizzle: spike in step 14 before building on it.
- Hono mounted in a Next route handler: keep to standard Request/Response, node runtime only.
- Docker image size and Testcontainers requiring Docker on every dev machine.
- Lazy recurrence materialization on read (v2) needs the unique key from step 13 to stay race-safe.
