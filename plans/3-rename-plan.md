# Plan: Rename the project to "Kitchen table"

Spec: [kitchen-table.md](../kitchen-table.md), decisions: [PRODUCT_SPEC.md](../PRODUCT_SPEC.md), previous plans: [1-starting-plan.md](1-starting-plan.md) (backend, done), [2-ui-plan.md](2-ui-plan.md) (UI).

The spec file is already `kitchen-table.md`; this plan fixes the links to it and the leftover old names.

## Decisions

- Package scope `@money/*` becomes `@kitchen-table/*`.
- Display name: "Kitchen table".
- Example compose file: Postgres user and database `money` become `kitchen_table`.
- The workspace folder `money-manager` and the git remote are not renamed.

## Steps

### Phase 1: Docs (parallel)

1. [kitchen-table.md](../kitchen-table.md): title (L1) and first sentence (L3) from "Expense tracker" to "Kitchen table".
2. [README.md](../README.md): title and intro (L1, L3); link to `kitchen-table.md`.
3. [PRODUCT_SPEC.md](../PRODUCT_SPEC.md): title (L1); links at L16 and L94 to `kitchen-table.md`.
4. [plans/1-starting-plan.md](1-starting-plan.md): title (L1) and spec link (L3).
5. [plans/2-ui-plan.md](2-ui-plan.md): spec link (L3); `@money/*` mentions (L17, 39, 40, 50, 99).

### Phase 2: Display strings (parallel)

6. [apps/web/messages/en.json](../apps/web/messages/en.json) and [apps/web/messages/it.json](../apps/web/messages/it.json): `appName` to "Kitchen table" (L3).
7. [apps/web/app/layout.tsx](../apps/web/app/layout.tsx): metadata title (L7).
8. [packages/server/src/http/app.ts](../packages/server/src/http/app.ts): OpenAPI title to "Kitchen table API" (L117).
9. [openapi.json](../openapi.json): regenerate (title at L4), do not edit by hand.

### Phase 3: Scope rename

10. Package names: root `money-manager` becomes `kitchen-table`; `@money/web`, `@money/server`, `@money/domain`, `@money/api-client` move to the new scope. Update the dependency entries in `apps/web/package.json` and `packages/server/package.json`, and the `db:*` filters in the root [package.json](../package.json).
11. Replace `@money/` imports in about 15 files under `apps/web` and about 10 under `packages/server/src`. [apps/web/next.config.ts](../apps/web/next.config.ts) `transpilePackages` (L12) too.
12. [eslint.config.mjs](../eslint.config.mjs): import-boundary patterns and messages (L76-109).
13. [tests/boundaries.test.ts](../tests/boundaries.test.ts): code strings using `@money/*`.
14. [Dockerfile](../Dockerfile): `pnpm --filter @money/web build`.
15. [pnpm-lock.yaml](../pnpm-lock.yaml): regenerate with `pnpm install`, do not edit by hand.

### Phase 4: Runtime identifiers

16. [packages/server/src/runtime.ts](../packages/server/src/runtime.ts): `Symbol.for('money-manager.runtime')` to `Symbol.for('kitchen-table.runtime')` (L43).
17. [docker-compose.yml](../docker-compose.yml): `POSTGRES_USER`, `POSTGRES_DB`, `pg_isready` flags and `DATABASE_URL` to `kitchen_table`; `SMTP_FROM` to `kitchen-table@example.com`.

### Phase 5: Verification

- `pnpm install`, regenerate OpenAPI, then `pnpm check` (stay green at 227 tests).
- `pnpm --filter @kitchen-table/web build`.
- Grep for `money-manager`, `@money/`, `expense-tracker`, `Expense tracker`: only the workspace folder path should remain.
- Update the repo notes in `/memories/repo/money-manager.md` with the new filter name.

## Out of scope

- Renaming the workspace folder or git remote.
- Domain terms such as "expense" and `budget_items`.
- Database schema changes.

## Notes

- Existing local databases with user and database `money` need their Postgres volume recreated, or the old compose values kept, after step 17.
