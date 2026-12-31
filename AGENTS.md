# AGENTS.md

Kitchen Table: self-hosted multi-user, multi-currency household finance app, **already running on several self-hosted instances**. Updates must not break them.

Docs: `kitchen-table.md` (requirements), `PRODUCT_SPEC.md` (business rules, decisions, UI lessons), `README.md` (deploy, config, API policy), `plans/` (history of shipped work; `plans/4-next-plan.md` also lists decisions and open checks).

## Layout
- `packages/domain`: pure logic (money, balances, budgets, recurrence, calendar, search, CSV import). No I/O.
- `packages/server`: Drizzle/Postgres (`src/db`, `drizzle/` migrations), `src/services`, Hono routes with Zod schemas (`src/http`), Better Auth, hourly job.
- `packages/api-client`: client typed from `openapi.json` (`src/schema.ts` is generated).
- `apps/web`: Next.js PWA; mounts the server at `/api`. Service worker `public/sw.js`, offline queue `lib/offline.ts`.
- `e2e/`: Playwright.
- Import boundaries are ESLint rules (`eslint.config.mjs`), tested by `tests/boundaries.test.ts`. Web imports the server only in `app/api/[[...route]]/route.ts` and `instrumentation.ts`.

## Commands
- `pnpm check`: lint, typecheck, tests, OpenAPI drift, DB schema drift. Run before finishing.
- API change: `pnpm openapi:generate`. DB change: `pnpm db:generate`. Commit the output.
- `pnpm e2e`: build web + Playwright (not part of `check`).
- `Makefile` wraps these; `make run` starts Docker Compose.
- Server tests use `TEST_DATABASE_URL`, else Testcontainers, else PGlite.

## Upgrade safety
- Instances update by rebuilding from a checkout; migrations run at startup. There is no down migration.
- Never edit, rename or reorder a shipped migration. Add a new one that keeps existing data (new columns nullable or with a default).
- `/api/v1` changes are additive only (README "API stability"). Offline clients replay queued writes after an update, so keep accepting old `sync` payloads and old IndexedDB queue entries.
- Bump `VERSION` in `sw.js` if cached data becomes incompatible.
- New env vars are optional and default to current behavior. Do not tighten validation of existing ones.
- In `docker-compose.yml` keep the `db-data` volume, DB name and user, project name (do not add `name:`) and Postgres major version (17).
- Keep `BETTER_AUTH_SECRET` use and the `mm_` API key prefix compatible: sessions and keys must survive updates.

## Configuration
- Env vars for the deployment; admin-editable defaults for new users live in the `default_settings` table.
- A new env var goes in all of: `packages/server/src/config.ts`, `docker-compose.yml` (`environment` is an explicit list), `.env.example`, README "Configuration".
- The web app reads `DEFAULT_LANGUAGE`, `ACCENT_COLOR` (`lib/locale.ts`, `lib/accent.ts`), `APP_NAME` and `DEFAULT_CURRENCIES` (`lib/instance.ts`) directly; keep its fallbacks equal to `config.ts`.
- `DEFAULT_LANGUAGE` seeds `default_settings` on first start only; later changes affect just public pages and invite/reset emails. `DEFAULT_TIMEZONE` is also first-start only.
- `DEFAULT_CURRENCIES` applies to users and groups created afterwards.
- Do not hardcode the app name in user-facing text; use `config.appName` (server) or `appName()` (web, also `common.appName` in messages).
- Record operator-visible changes and upgrade steps in `CHANGELOG.md`. `test/upgrade.test.ts` in the server package boots the current code on an old schema.

## Rules
- pnpm only. TypeScript pinned 5.9.3; do not upgrade.
- Money: bigint minor units (integer strings in the API), never floats. No cross-currency conversion except explicit conversion transactions.
- UI strings go in `apps/web/messages/{en,it}.json`. Server-side text is separate, also both languages: `services/mail.ts`, `services/notifications.ts`, `i18n/defaults.ts`.
- Read `pnpm-workspace.yaml` before editing it (pnpm rewrites it).
- Keep this file current when layout, commands, config or these invariants change.
