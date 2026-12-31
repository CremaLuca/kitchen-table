# Product Spec: Kitchen table

## Product Overview
Self-hosted, multi-user, multi-currency web app (PWA) to track expenses, earnings, budgets and balances for household finance. Single container plus PostgreSQL, configured only through env vars.

## Target Users
- Single users, couples, families
- At most 5 users per instance, median 1
- Self-hosters comfortable with Docker; HTTPS is their responsibility
- Third-party frontend authors (via public API)

## Problem Statement
Households need one private place to track money across accounts and currencies, with shared budgets, without handing data to a third-party service.

## MVP Scope
Detailed behavior lives in [kitchen-table.md](kitchen-table.md).

In scope (proposed phases, to confirm):
- v1: accounts, expense/earning/transfer/conversion/balance adjustment, categories, calendar view, budget view, statistics, accounts/net worth view, search, CSV export and import, single-user plus admin-created users, basic public API, i18n (en, it), light/dark
- v2: groups, sharing, repeating transactions, notifications
- v3: offline sync (create/edit transactions)

Out of scope for v1 (decided):
- Receipt attachments
- Expense splitting between members
- Debt/lending tracking
- Currency conversion rates between currencies for totals or net worth

## Key Business Rules
- One owner (user or group) per account; accounts are never transferred
- Account type is one of six built-in types (stored as keys `cash`, `checking`, `savings`, `investments`, `benefits`, `lending`, translated in the UI) or a user-defined type chosen via "Other…". Custom types are per owner and derived from accounts: no table, and a type vanishes once no account of that owner uses it
- Hidden accounts are excluded from budgets, statistics, search; included in net worth
- No automatic currency conversion anywhere; totals, budgets, statistics and net worth are per currency
- Balance adjustments (including initial balances) are excluded from budgets, statistics and earnings/expenses sums
- Categories are per owner (user or group), seeded from translated instance defaults
- A category with transactions cannot be deleted; the settings screen links to a search for them, and every category has a search shortcut
- Days are bucketed in the user's timezone; the first day of the week is a user setting (the UI offers Monday, Saturday or Sunday)
- Recurring transactions are generated lazily, with optional end date; edits target one, this-and-future, or all; projected balances go as far as the user's date picker (at most 10 years); reads without an end date generate up to one year ahead
- Balance adjustments cannot repeat; a skipped occurrence is a tombstone and stays skipped; detached occurrences survive bulk edits and deletes
- A group has a single administrator (its creator, no transfer) who cannot leave, only delete the group; invites carry a viewer/editor role
- Revoking a share removes access on the next request; the owner filter only narrows what the user may already see
- Owner filter: `owners` query on reads (`user:<id>`, `group:<id>`); omitted = everything readable, empty = yourself only. The web app remembers the choice per user in the browser
- A share limited to some accounts exposes only the categories and currencies those accounts use, never the owner's whole lists
- Totals over several owners never add the same currency code with different precisions; such amounts carry `precision`
- A user who administers a group cannot be deleted until the group is deleted; transfers between a deleted user's accounts and group accounts are deleted with the personal account
- Password reset links are one-time, expire after 24 hours by default, replace earlier unused links and end all sessions of the user
- Search keywords are written `_name:`, `_note:`, etc.; there is no legacy form without the underscore
- Admin can create a one-time password-reset link for users with local credentials and delete users (personal data deleted, memberships removed, group transactions kept)
- An optional operator-configured OIDC provider may provision users without an invite. It automatically links a provider-verified email to an existing account, including an administrator, even when the local email was unverified; unverified provider emails cannot link. OIDC-only accounts have no local password. Logout also ends the current provider session when supported.
- Transfers are single-currency; the fee is in that currency
- Deleting an account deletes its transactions permanently; backups are the user's job. The delete confirmation says so only when the account has transactions
- Expense and earning amounts may be zero; transfers, conversions and their destination amounts must be positive, balance adjustments non-zero
- Budgets are monthly or yearly, always starting on the 1st, no rollover
- Budget bar: green below budget, orange from budget to budget x 1.3333, red above
- Notification when an expense (created or edited) pushes a category over budget (not to the author); transfers notify the viewers of both accounts
- Notifications are sent by the server on writes; the only scheduled work is an hourly in-process job for recurring-transaction reminders (single app instance assumed)
- Invite links without email are not bound to anyone
- API uses per-user tokens, no rate limiting
- Offline: create, edit and delete transactions only; conflicts on group data resolved by last update
- PWA features (install, offline, push) require HTTPS, provided by the user's reverse proxy
- Transfer fees count as expenses (calendar sums, the all-categories budget, statistics under "Fees"); the system Fees category cannot be assigned by hand and is not part of any per-category budget
- Transfers are deleted with either of their accounts; the other account's balance changes accordingly
- Currencies are per owner (seeded from an ISO list); a currency's precision is locked once an account or transaction (as source or destination) uses it, and a used currency cannot be deleted
- A sub-category budget needs a budget for its parent category in the same currency and cannot exceed it
- Categories keep their kind (expense or earning); a category with transactions or sub-categories cannot be deleted; only one level of sub-categories
- Hidden accounts are excluded from calendar sums, budgets, statistics and search; they are included in the transaction list, export, balances and net worth
- The app administrator manages users and defaults only and has no access to other users' financial data
- Public sign-up does not exist: users join through an invite link or are created by the administrator
- Search matches parent category names too; amounts are compared in major units by absolute value; dates are interpreted in the user's timezone
- Existing transactions can only be changed with the `updatedAt` last read; repeating an identical request is accepted
- Categories and currencies are seeded in the default language at user creation and are not retranslated when the user changes language
- Users create API keys themselves (optional expiry); a revoked or expired key stops working immediately

## Decisions Log
| Date | Decision | Alternatives | Rationale |
|---|---|---|---|
| 2026-10-25 | No currency conversion for net worth/totals | Manual rates, external rate API | Simplest; fits self-hosted, offline; per-currency totals |
| 2026-10-25 | Document reverse proxy requirement for PWA features | Drop push, built-in TLS | Browsers need secure context; app stays HTTP-only |
| 2026-10-25 | Categories per owner (user/group) | Instance-wide, per user only | Groups need independent lists |
| 2026-10-25 | Offline: create and edit transactions | Read-only, everything | Covers main use case with limited sync complexity |
| 2026-10-25 | Statistics use a currency selector | Convert to base currency | Consistent with no-conversion rule |
| 2026-10-25 | Balance adjustment type added; initial balance uses it | Initial balance as earning | Keeps stats and budgets clean; supports reconciliation |
| 2026-10-25 | Per-user timezone and first day of week | Browser tz, instance tz | Correct day bucketing when traveling |
| 2026-10-25 | Recurrence generated lazily, optional end date | Eager insert max 2 years | No cron; no hard end limit |
| 2026-10-25 | CSV import, receipts, splitting, debts out of v1 | Include | Keep v1 small |
| 2026-10-25 | Projected balances go to any user-picked date | Fixed horizon | Lazy generation makes it cheap |
| 2026-10-25 | Transfers single-currency only, fee in same currency | Cross-currency transfers | Use currency conversion for FX; simpler model |
| 2026-10-25 | Account deletion is permanent | Archive/soft delete | Simplicity; user handles backups |
| 2026-10-25 | Budgets start on the 1st only | Custom start day | Simplicity |
| 2026-10-25 | Over-budget notification per category | Percentage thresholds | Simplicity |
| 2026-10-25 | Unbound invite links when no email | Require email | Email is optional |
| 2026-10-25 | API tokens, no throttling | Sessions, rate limits | Internal/fair use |
| 2026-10-25 | Implementation: Next.js full-stack, TypeScript only, PostgreSQL, single container | Next.js + NestJS/Fastify API; Django + DRF + React PWA | Team preference, one language, fits request-driven notifications; keep money rules in a shared domain layer used by UI and API |
| 2026-10-26 | Backend-first: pure domain package, Hono REST API mounted in Next.js, UI only through the generated API client | UI calling services directly | Keeps the public API the single contract; rules testable without a database |
| 2026-10-26 | Transfer fees are expenses in sums, budget total and statistics (as "Fees") | Exclude fees from sums | Fees are real money lost; the spec already lists them in statistics |
| 2026-10-26 | Deleting an account also deletes its transfers | Keep the counterpart as an earning/expense | Matches "permanent delete"; simplest, documented in the API |
| 2026-10-26 | Currencies per owner, precision locked once used | Instance-wide currencies, free precision edits | Per-owner customization (buoni pasto) without corrupting stored amounts |
| 2026-10-26 | Sub-category budgets require a parent budget in the same currency | Allow orphan sub-category budgets | The "<= parent" rule needs a parent to compare against |
| 2026-10-26 | Hidden accounts stay visible in the transaction list and export, hidden from sums, budgets, statistics, search | Hide everywhere except net worth | Hiding is about reporting; the data stays reachable and exportable |
| 2026-10-26 | Admin has no access to other users' data | Admin sees everything | Privacy in households; admin only manages users and defaults |
| 2026-10-26 | No public sign-up; invites expire (24 h default; 1, 8, 24 or 48 h in the UI), are one-time, optionally bound to an email; admin can also create users directly | Open registration | Self-hosted, at most 5 users |
| 2026-10-26 | Adjustments accept a signed difference or a target balance | Difference only | Reconciliation is naturally expressed as "balance should be X" |
| 2026-10-26 | Optimistic concurrency on `updatedAt` for every PUT; identical retries succeed | Last write wins | Safe retries and lost-update protection for third-party clients |
| 2026-10-26 | CSV export in major units; text cells starting with `= + - @` are prefixed with `'` | Raw minor units; unescaped cells | Readable in spreadsheets and safe against formula injection |
| 2026-11-09 | CSV import reads only our own export format; partial success with a per-row report; missing accounts, categories, currencies and tags are created; rows matching an existing transaction are skipped unless asked otherwise | Bank formats and column mapping; all-or-nothing | Round trip and restore without a mapping UI; one bad row should not block the rest |
| 2026-10-26 | `apps/web` may import the pure `domain` package (money parse/format, conversion math, calendar helpers); `server` stays banned | Duplicate the rules in the UI, or move them into the API | One implementation of money rules; `domain` has no IO |
| 2026-10-26 | Theme (light/dark) is per device; language and earning/expense colors are per user | All per user | A phone and a desktop can differ in lighting; colors and language follow the person |
| 2026-10-26 | Login, logout and password change are `/api/v1/auth/*` wrapper endpoints | UI calls Better Auth routes directly | The generated client covers everything the UI needs; same-origin check and cookie handling in one place |
| 2026-10-26 | Web UI is client-rendered (TanStack Query, session cookie); route guard is client-side via `/me` | Server components, Next proxy redirect | The REST API stays the only data path; no data fetching on the Next server |
| 2026-10-26 | PWA has a manifest, icons and a service worker (app shell, read cache, offline queue); push and install need HTTPS | Manifest only | Offline and push were built after the first UI pass |
| 2026-10-26 | Browser end-to-end tests (`pnpm e2e`) run against the PGlite socket server and are outside `pnpm check` | Part of `pnpm check`; Testcontainers | Needs a browser and a production build; keeps the pre-push hook fast |

## Working Notes (lessons from building the UI)

The UI session lost most of its time on tooling and on e2e debugging loops, not on the features. Check these first.

Environment (Windows, git-bash, corporate proxy):
- `node` is a `winpty` alias: any redirected or piped stdout fails with "stdout is not a tty". Use `command node ...` (or `pnpm exec tsx ...`).
- Terminal tools can close on heredocs that call `python3`; write files with the editor tools, not shell heredocs.
- `create_file` refuses to overwrite: delete the file first, or use the edit tools.
- `pnpm check` takes 2-3 minutes (20 vitest workers, PGlite per file) and exceeds a 120 s tool timeout. Redirect to a log (`pnpm check > /tmp/check.log 2>&1`) and read it when done. Iterate with `pnpm exec vitest run --project web` and `pnpm --filter @kitchen-table/web typecheck` instead.
- Playwright cannot download Chromium (TLS inspection: `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`). Use an installed browser: `PW_CHANNEL=msedge pnpm e2e`. Do not disable TLS verification.
- `pnpm e2e` rebuilds the app (about a minute). When only `e2e/*.spec.ts` changed, run `PW_CHANNEL=msedge pnpm exec playwright test`.
- Plain `curl` to localhost goes through the proxy; use `--noproxy '*'` or Node `fetch`.

Behaviors that looked like app bugs:
- Better Auth throttles sign-in to 3 per 10 s per client. `POST /api/v1/auth/login` turns every non-OK answer, including the 429, into a 401 "Invalid username or password", so a correct password can look wrong. e2e logs in once and reuses the cookie (`e2e/.auth`). Known gap: the wrapper should pass 429 through.
- Standalone Next output has no `.next/static` or `public`: copy both next to `server.js` (Dockerfile and `e2e/global-setup.ts` do).
- A label that wraps a `<select>` has the option texts in its text, so Playwright `getByLabel('X', { exact: true })` finds nothing; match the prefix with a regex. A `CurrencySelect` with its own `aria-label` also hides the wrapping label.
- `position: fixed` bars create stacking contexts: a dropdown inside the top bar (`z-40`) cannot rise above the nav unless the bar itself is higher.

Rules for new UI code:
- Forms that read reference data (accounts, currencies, categories) into `useState` defaults must render only after that data is loaded; otherwise defaults come out wrong (the budget editor picked AED).
- Money amounts are minor-unit strings; times are ISO instants. `datetime-local` has minute precision, so keep the exact instant while the field is untouched, otherwise balance adjustments and ordering inside the same minute are wrong.
- Test with seeded `QueryClient` data (`apps/web/test/render.tsx`); no network is needed for component tests.

Debug e2e failures in this order: the Playwright error-context page snapshot, then a direct `fetch` probe of the API, then the app code. Probing the login endpoint with a loop of requests found the throttle in one run, after four failed full runs.

## Open Questions
See the "Open questions" section in [kitchen-table.md](kitchen-table.md).
kitche
Still open after the backend implementation: per-type notification preferences, API versioning policy beyond the `/api/v1` prefix, backup/restore guidance, licensing, project name. Implementation status and remaining work: [plans/1-starting-plan.md](plans/1-starting-plan.md).
