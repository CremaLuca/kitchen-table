# Plan 12: CSV import

Round-trip import of the file produced by `GET /api/v1/transactions/export.csv`. Server-side parse, resolve and validate; per-row report; missing entities are created.

Spec updates: remove "CSV import" from the out-of-scope lists in [PRODUCT_SPEC.md](../PRODUCT_SPEC.md) and [kitchen-table.md](../kitchen-table.md).

## Decisions

- Format: only our own export format. No bank CSVs, no column-mapping UI.
- Export changes (both are part of this plan):
  - New optional trailing `owner` column: display name of the user or group that owns the transaction's account(s).
  - Balance adjustments are exported with `type` = `adjustment` (signed amount in `source_amount`, currency in `source_currency`), instead of being folded into expense/earning-like rows. Needed so they stay out of statistics and budgets after import.
  - New columns are appended last, so older files (no `owner`, no `adjustment` rows) still import.
- Owner per row: the `owner` column is resolved by display name among owners the actor can write to. If the column is missing or empty, the request's default owner is used. Ambiguous or unwritable owner fails that row.
- Missing entities are created, per owner, through the existing upserts:
  - Accounts: type `cash`, default currency from the row.
  - Categories and sub-categories: matched on kind + parent + name. The system Fees category is never created or assigned.
  - Currencies: precision from the ISO table; for codes not in the table, the maximum number of decimals seen in the file for that code. Precision locks once used.
  - Tags: created by `setTags`.
- Names match exactly, case-insensitive, within the owner. Several matches (same account or category name twice) fail that row.
- Partial success: valid rows are imported, failures are reported with row number and code. No all-or-nothing.
- Duplicates: a row matching an existing transaction (owner, account, type, instant, amount, currency, name) is skipped by default; `duplicates=import` imports it anyway.
- Notifications: suppressed per row. After the commit, one summary notification per affected shared owner, and one budget-exceeded check per category.
- Recurrence: the export has no recurrence data, so rows import as one-off transactions.
- Parser: add a CSV parser dependency (e.g. `csv-parse`) to `packages/server`. Needs explicit approval at install time; version to be checked against the manifest.
- Transport: raw `text/csv` body with query params, no multipart (the codebase has no upload handler).
- Limits: e.g. 5 MB and 10,000 rows, rejected with a clear error. The framework's default body limit is not verified.
- Out of scope: undo of an import, third-party formats, receipts.

## Phase 1: Row mapping (domain, pure)

1. `packages/domain/src/csv-import.ts`: function turning a raw row into a normalized row or an error code.
   - Reuse `parseAmount` ([money.ts](../packages/domain/src/money.ts)); reject excess precision.
   - Undo the formula-escape `'` prefix only when the rest starts with `=`, `+`, `-`, `@`, tab or CR. A literal leading apostrophe followed by those characters is ambiguous (documented).
   - Split `tags` on `;` (a tag containing `;` cannot round-trip; documented).
   - Datetime: ISO instant; also accept `YYYY-MM-DD` and local date-time, interpreted in the user's timezone with `zonedDateTimeToInstant`.
   - Type mapping, the inverse of [export.ts](../packages/server/src/services/export.ts):
     - `expense`: source account/currency/amount.
     - `earning`: destination account/currency/amount.
     - `transfer` with same source and destination account and different currencies: conversion.
     - `transfer` otherwise: transfer with `fee`; currencies must match.
     - `adjustment`: signed difference.
2. Domain tests: each type, escaping, bad amounts, excess precision, BOM, CRLF, quoted newlines, missing optional columns.

## Phase 2: Export changes (parallel with 1)

3. `packages/server/src/services/export.ts`: append `owner`; emit `adjustment` rows; update `HEADER`.
4. Update export tests in `packages/server/test/reports.test.ts`, `permissions.test.ts`, `sharing.test.ts`.
5. Update the CSV export wording in `PRODUCT_SPEC.md` and `kitchen-table.md` (columns, adjustment type).

## Phase 3: Server import (needs 1 and 2)

6. `packages/server/src/services/import.ts`, per row:
   - Resolve the owner with `resolveOwner` / `assertCan` ([authz.ts](../packages/server/src/authz.ts)).
   - Resolve or create accounts, categories, currencies and tags (`upsertAccount`, `upsertCategory`, `upsertCurrency`, `setTags`).
   - Dedup check.
   - Create with `upsertTransaction` and a fresh UUID.
   - Row by row, modelled on [sync.ts](../packages/server/src/services/sync.ts).
   - Result: `{ created, skipped, failed: [{ row, code, message }] }`, plus lists of created entities.
7. Summary notification and per-category budget check in [notifications.ts](../packages/server/src/services/notifications.ts); failures are logged, never fatal.
8. Routes in `packages/server/src/http/routes/transactions.ts`:
   - `POST /api/v1/transactions/import/preview`: dry run; creates nothing, including entities; reports what would be created, skipped and failed.
   - `POST /api/v1/transactions/import`: commit.
   - Query params: default `owner`, `duplicates` (`skip` | `import`).
   - Enforce size and row limits.
9. Server tests (PGlite, [harness.ts](../packages/server/test/harness.ts); call `rt.app.request` directly for raw bodies):
   - export-to-import round trip for all types, including adjustments and owner column;
   - created entities and ISO precision;
   - duplicates skip and import;
   - permissions (viewer and unwritable owner rows fail);
   - partial failures;
   - preview creates nothing;
   - no per-row notification, one summary;
   - limits;
   - an old-format file without `owner` still imports.

## Phase 4: API contract (needs 3)

10. `pnpm openapi:generate`; commit `openapi.json` and the api-client schema.

## Phase 5: Web (needs 4)

11. `ImportSection` in `apps/web/components/settings/account.tsx`, next to `ExportSection`:
    - file picker, default owner select (`owner-select.tsx`), duplicates option;
    - "Preview" shows counts and the first N errors;
    - "Import" shows the result and offers a failed-rows download;
    - on success call `useInvalidateData` ([queries.ts](../apps/web/lib/queries.ts)), because reference data may be created.
12. i18n keys in `apps/web/messages/en.json` and `it.json` under `settings`.
13. Component test with `renderApp`; e2e step: upload a fixture, then check the calendar and accounts.

## Verification

- `pnpm exec vitest run --project domain`, then `--project server` and `--project web`.
- `pnpm openapi:generate`, then `pnpm check` (redirect to a log; it exceeds a 120 s tool timeout).
- `PW_CHANNEL=msedge pnpm e2e`.
- Manual: export, delete data, import, compare balances and statistics.

## Risks

- Names are not unique in the schema; ambiguous names fail rows rather than guess.
- Import into an existing account with a different default currency is allowed (multi-currency accounts); only new accounts take the row currency.
- Large files hold one request open; limits keep it bounded. Body limit of the hosting layer is not verified.
- Apostrophe unescape and `;` in tags are lossy edge cases.
