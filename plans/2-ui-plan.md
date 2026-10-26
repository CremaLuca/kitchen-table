# Plan: v1 web UI and API gaps

## Status (updated 2026-10-26)

Phases A-D are implemented. `pnpm check` is green and `pnpm e2e` passes 9 flows against the PGlite socket server (run with an installed Edge: `PW_CHANNEL=msedge pnpm e2e`, because the Chromium download is blocked on the dev machine). Not done: the manual phone/desktop, light/dark and en/it pass (verification step 3), and `docker compose up --build` (see the deferred list).

Notes from the implementation:

- Better Auth throttles sign-in (3 per 10 s per client), so the e2e flows log in once and reuse the cookie.
- The standalone build leaves out `.next/static` and `public`: the Dockerfile copies both, the e2e global setup copies them next to `server.js`.
- A transaction left on its default date is stored with the exact current instant (not the minute shown), so a balance adjustment entered right after sees all earlier entries.

Spec: [kitchen-table.md](../kitchen-table.md), decisions: [PRODUCT_SPEC.md](../PRODUCT_SPEC.md), previous plan: [1-starting-plan.md](1-starting-plan.md) (backend, done).

Build the v1 UI in `apps/web` on top of the existing REST API, after closing the few API gaps the UI needs. Scope is v1 only: no recurrence, groups, sharing, notifications or offline sync. Real Postgres and Docker verification is deliberately not part of this plan.

## Decisions

- Rendering: client-side (`"use client"` pages), TanStack Query, same-origin calls with the session cookie. No server-rendered data fetching.
- Stack: Tailwind, shadcn/ui, TanStack Query, next-intl, next-themes, shadcn charts (Recharts), lucide icons.
- Auth: new wrapper endpoints under `/api/v1/auth` so the generated client covers everything (login, logout, change password).
- i18n: next-intl without URL prefix. Language comes from the user's setting (or a cookie); login and invite pages use `DEFAULT_LANGUAGE`, read from the env inside the web app (no API change).
- Theme (light/dark) is per device (localStorage); language and earning/expense colors are per user.
- Layout: mobile-first (Android-like bottom tabs, FAB, bottom-sheet modals), responsive up to desktop.
- PWA: manifest and icons only. No service worker (offline and push are later and need HTTPS).
- Autocomplete and account type hints: one `GET /api/v1/suggestions` endpoint. Account `type` stays free text with suggestions.
- `apps/web` may import the pure `@kitchen-table/domain` (money parse/format, conversion math, calendar helpers) besides `@kitchen-table/api-client`. `@kitchen-table/server` stays banned except the existing catch-all route and `instrumentation.ts`.
- Route guard: client-side only (via `GET /api/v1/me`). A Next proxy redirect is not added.
- Admin UI included: users, invites, default settings for new users.
- E2E (Playwright) runs against the PGlite socket server, as a separate `pnpm e2e` script outside `pnpm check` and the pre-push hook.
- No owner-picker checkbox: groups and sharing are out of scope. Calendar, balances and statistics keep covering every readable account.

## Phase A: API gaps (blocks the screens that need them)

1. `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`, `POST /api/v1/auth/password` in `packages/server/src/http/routes/account.ts`.
   - Each wraps the Better Auth call.
   - Login sets the session cookie, is public (add to `PUBLIC_PATHS` in `http/app.ts`) and gets the same-origin check.
   - Logout clears the cookie.
   - Password change requires the current password.
2. `GET /api/v1/suggestions?kind=name|tag|accountType&q=`.
   - Distinct values from data the caller can read.
   - `accountType` also returns the spec defaults (Cash, Checking account, Savings, Investments, Benefits, Lending).
3. Contract tests in `packages/server/test` for both, with entries in the permission matrix. Run `pnpm openapi:generate` and commit `openapi.json` and the client schema.

Exit: `pnpm check` green with the new endpoints in the generated client.

## Phase B: web foundation (depends on A for the auth types)

4. Dependencies in `apps/web/package.json`: Tailwind, shadcn/ui, TanStack Query, next-intl, next-themes, Recharts, lucide-react. Add `@kitchen-table/domain` as a workspace dependency (already in `transpilePackages`).
5. Relax the `apps/web` rule in `eslint.config.mjs` to allow `@kitchen-table/domain` and keep `@kitchen-table/server` banned. Update `tests/boundaries.test.ts` (web may import domain; still may not import server).
6. Vitest project for web (jsdom, Testing Library) in `vitest.config.ts` so `pnpm check` runs component tests.
7. Client layer:
   - same-origin `createApiClient` provider and a TanStack Query client with query-key conventions and invalidation after writes
   - 401 redirects to `/login`
   - 409 shows a "changed elsewhere" message and refetches (every PUT needs the last `updatedAt`)
   - client-generated UUIDs for new rows
8. i18n: next-intl with `en` and `it` message files, language from the user's setting or cookie, `DEFAULT_LANGUAGE` for public pages.
9. Styling: light/dark with next-themes; earning and expense colors from user settings exposed as CSS variables.
10. App shell: client auth guard via `/me`; bottom tabs (calendar, budget, statistics, accounts); top bar with search field and menu; red FAB bottom right; modals as bottom sheets on mobile; initial tab from `settings.defaultView`.
11. Shared money components built on `@kitchen-table/domain`: amount input (minor units, per-currency precision), money formatter, currency selector.

## Phase C: screens (after B; steps 12-20 are independent of each other)

12. `/login` and `/invite/[token]`. The invite page inspects the token, then accepts it. Accept does not log in, so the UI logs in right after.
13. Add/edit transaction modal (FAB):
    - tabs for expense, earning, transfer, conversion (expense preselected)
    - name and tag autocomplete from `/suggestions`
    - category and sub-category selects
    - conversion rate and destination amount kept in sync with the `domain` conversion helpers
    - datetime shown and entered in the user's timezone
    - delete
14. Calendar view (`/calendar?month=`):
    - 6x7 grid starting on the user's first weekday; month picker, arrows and swipe
    - totals header with one row per currency
    - today highlight, greyed days outside the month
    - day modal listing transactions (`GET /transactions?from&to`): edit with back and save, "+" row at the bottom
15. Budget view and editor:
    - rows per category with collapsible sub-categories
    - bar with a marker at 75%; green, orange and red from `/budget/status`
    - editor for `/budget`: period, per-currency amounts, included accounts
16. Statistics view: earnings and expenses pies by category (sub-categories collapsed), currency selector, date-range picker with presets (this week, last 7 days, this month, last 30 days, this year, last 365 days).
17. Accounts and net worth view:
    - accounts grouped by type, current and projected balance per currency, projection date picker, net worth per currency
    - account create, edit, hide, delete (delete warns that its transactions are removed)
    - balance adjustment action with signed difference or target balance
18. Search bar: keyword hints on focus (name, note, tag, type, account, category, amount, date, currency), paginated results from `/search`.
19. Settings and management:
    - profile: language, timezone, first weekday, colors, default view
    - change password, logout
    - categories (one-level sub-categories), custom currencies (precision locked once used)
    - API keys (create, show once, revoke)
    - CSV export button (`/transactions/export.csv`)
20. Admin screens (admin only): user list and create user, invite links (create, show, revoke), default settings for new users.

## Phase D: PWA, tests, docs (after C)

21. Web manifest and icons in `apps/web`; no service worker.
22. Component tests (Vitest and Testing Library): amount input, conversion form sync, budget bar boundaries, calendar grid week math.
23. Playwright e2e (`pnpm e2e`):
    - global setup starts `packages/server/scripts/pglite-server.ts`, then the built standalone app with admin env vars
    - flows: login, create account, add expense/earning/transfer/conversion, calendar totals, budget status, statistics, search, invite join
24. Update `README.md`, `plans/1-starting-plan.md` status and `PRODUCT_SPEC.md` (decisions log: web imports pure domain; theme per device; auth wrapper endpoints).

## Verification

1. `pnpm check` green: new contract tests, web component tests, boundary test, OpenAPI drift check.
2. `pnpm e2e` green against the PGlite socket server.
3. Manual pass on a phone-sized viewport and desktop: light and dark, en and it, custom earning/expense colors.
4. `next build` standalone still starts with `@kitchen-table/domain` imported in web.

## Deferred / known gaps

Carried over from plan 1 and not part of this plan:

- Docker and real-Postgres verification: `docker compose up --build`, `curl` with a token, image size, alpine `wget` healthchecks, running `pnpm check` on Testcontainers Postgres (all tests so far ran on PGlite).
- Open product questions: password reset without email, user deletion, group-admin transfer.
- SMTP settings are parsed but nothing sends email; invite links are returned in the admin response only.
- CORS is not configured (third-party browser frontends on another origin will need it).
- No owner selection parameter for calendar, balances, statistics (needed with groups and sharing); budget endpoints cover only the caller's own budget.
- In statistics the Fees group is reported with the owner's Fees category id.
- A `drizzle-kit` schema-vs-migrations drift check in `pnpm check`.
- Startup admin bootstrap is not safe if two app instances run at once (single container assumed).
- No `deleted_at` yet (v3).
- v2: groups (tables, `memberships` and role logic in `authz.ts` exist; no routes, no group seeding via `seedOwner`), sharing (`shares` table and `can()` support exist; no routes), recurrence (`repetitions` table, unique `(repetition_id, occurrence_date)` and the domain generator exist; no materialization or edit-scope logic), notifications (tables exist; web-push with VAPID env vars not started).
- v3: offline sync with Dexie, `deleted_at` tombstones.
