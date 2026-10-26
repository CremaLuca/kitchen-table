# AGENTS.md

Kitchen Table: self-hosted multi-currency household finance app. Spec: `PRODUCT_SPEC.md` (behavior), `kitchen-table.md` (requirements), `plans/` (roadmap).

## Layout
- `packages/domain`: pure logic (money, recurrence, budget, calendar). No I/O.
- `packages/server`: DB (Drizzle/Postgres), services, API, Better Auth.
- `packages/api-client`: types generated from `openapi.json`.
- `apps/web`: Next.js PWA. `e2e/`: Playwright.
- Boundaries between packages enforced by `tests/boundaries.test.ts`.

## Commands
- `pnpm check`: lint + typecheck + tests + openapi drift. Run before finishing.
- API change: `pnpm openapi:generate`. DB change: `pnpm db:generate`.
- `pnpm e2e`: build web + Playwright.

## Rules
- pnpm only. TypeScript pinned 5.9.3; do not upgrade.
- Money: bigint minor units, never floats. No cross-currency conversion except explicit conversion transactions.
- User-facing strings go in `apps/web/messages/{en,it}.json`, both languages.
- Server tests fall back to PGlite when no Postgres is available.
- Config via env vars only.
- Read `pnpm-workspace.yaml` before editing it (pnpm rewrites it).
