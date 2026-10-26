# Plan 4: Next steps

Plans 1-3 done. Order: features first (recurrence, groups, sharing), then polish, verification, then email/push/offline.
Every phase ends green on `pnpm check`; contract changes run `pnpm openapi:generate`.

Status: Phase 0 done. Phase 1 done (server, web, e2e). Phase 2 done (server + web). Phase 3 and Phase 4 done (server + web, unit and API tests). Phase 5 done. Phase 6: tooling and docs done (Playwright projects, axe, drift check, `TEST_DATABASE_URL` path, backup/API policy/licensing/CORS docs); not run in this environment (no Docker, no PostgreSQL): the Docker build and compose smoke test, the real-PostgreSQL server run, and the manual phone/desktop pass. Phase 7 done (SMTP, push, offline; unit and API tests, plus an offline e2e flow). Open items are listed at the bottom.

## Decisions

- Search keywords use `_note:` style (`_type:`, `_account:`, ...). No legacy `note:`.
- Calendar/budget aligned to spec: daily net row, `1.M` first-cell label, inverted today header, editor back button, sub-rows collapsed.
- Recurrence: adjustments cannot repeat. Edit scopes `this` / `future` / `all`. `all` = template + non-detached occurrences; detached never overwritten. Skip = tombstone. Month-end clamping already in domain.
- Horizon: materialize to requested date. Unbounded reads (list/search/export without end) capped at today + 1 year. Projection hard cap 10 years.
- Groups: single admin = creator, no transfer. Invite roles viewer/editor, optional email binding, otherwise first-claim. Invite accepted by logged-in user or creates new account. Admin cannot leave, only delete.
- Sharing: revoke = data disappears next request, no copies. Owner filter only narrows, never grants.
- Cross-owner transfer needs write on both accounts.
- Mixed-owner totals grouped by (code, precision).
- Budget view: owner switcher (me / each group), one budget per owner.
- Group invites may create accounts; env `GROUP_INVITE_SIGNUP` (default `true`) turns that off, then the invitee must log in and use `POST /join/{token}`.
- Owner is explicit: `ownerType`/`ownerId` in the body of account, category and currency creates, in the query of currency delete and the budget routes; omitted = yourself. Responses carry owner and `capabilities` (`write`, `manage`).
- Group deletion also removes transfers that touch its accounts (they cascade with the account).
- Admin: one-time password-reset link; delete user (personal data cascades, memberships removed, group transactions kept).
- Last phase: SMTP (nodemailer), web push, offline (service worker + IndexedDB queue, last-write-wins by `updatedAt`, read cache).
- Owner filter: `owners` query param on lists and reports (omitted = all readable, empty = yourself only); stored per user in the browser (localStorage), never server-side.
- Limited shares expose only the categories and currencies their accounts use (plus parents and system categories).
- Precision clash: amounts get an optional `precision` only when visible owners define a code differently; statistics take an optional `precision` query (lowest by default).
- User deletion is refused while the user administers a group. Password reset: `password_resets` table, 24 h default expiry, `/reset/{token}` page.
- Login throttling returns 429 `too_many_requests` with `details.retryAfterSeconds`.
- Search keywords are written with a leading underscore only; `_owner:` matches a username/name or a group name. The old `note:` form is plain text.
- Text colors for earnings/expenses are derived per theme (`--earning-text`, `--expense-text` mix the user color with black or white); the settings warning uses the 3:1 ratio because 4.5:1 cannot hold on a light and a dark background at once.
- API errors are translated client-side by `code` (`errors.codes.*`), the server message is the fallback.
- Balances are aggregated in SQL (effects are linear in amount, fee and destination amount); CSV export streams one page at a time.
- Email: nodemailer, optional. Invites with an email and reset links are mailed in addition to being returned (`emailed` flag). Placeholder addresses (`*.invalid`) are never mailed.
- Push: VAPID keys optional. Events are stored in `notifications` either way (inbox in Settings). Reminders run from an hourly job started by `createRuntime`, so a single app instance is assumed.
- Offline: service worker (`public/sw.js`) caches shell and GET data (network first, cleared on login/logout); the page queues transaction create/edit in IndexedDB (one write per id) and replays them with `POST /sync/transactions`. Group transactions resolve last-write-wins by the client change time, personal ones report a conflict. Transaction deletes (and series skips, via `scope`) are queued too (`delete: true` + `baseUpdatedAt` in the sync operation, same conflict rules; deleting something already gone is `deleted`). Unsynced creates, edits and deletes are overlaid on the day list and search results with a pending marker. Other writes stay online-only.

## Open

- Run, on a machine with Docker: `docker compose up --build` smoke test (health checks, a token request, image size), and `TEST_DATABASE_URL`/Testcontainers server tests (`pnpm test`) on real PostgreSQL.
- Manual pass on a phone and a desktop (light/dark, en/it, custom colors), including installing the PWA over HTTPS, enabling push and going offline.
- Pick a project license (see README).
- Offline: accounts, budgets, categories are read-only without a connection; background sync API is not used, the queue replays when the app is open. Calendar grid totals, balances and statistics ignore unsynced changes (only the day list and search overlay them).

## Phase 0 - Spec housekeeping

1. Update `kitchen-table.md` and `PRODUCT_SPEC.md` with decisions above (search syntax, single admin, no repeating adjustments, horizon policy, user deletion, password reset).

## Phase 1 - Repeating transactions

1. Schema (new migration): detached flag + skipped marker on `transactions`; materialized-through watermark on `repetitions`; owner index; rule checks; typed `template` JSONB. Keep unique `(repetitionId, occurrenceDate)`.
2. Concurrency: move `resolveWrite` check inside the write transaction, UPDATE filtered by `updatedAt` (`packages/server/src/concurrency.ts`).
3. Materializer `services/recurrence.ts` on `occurrencesBetween`: idempotent, one transaction, serialized per series, local time of day in owner timezone.
4. Read hooks (depends on 3): `listTransactions`, `getBalances` (max(today, asOf)), `getCalendar`, `getStatistics`, `getBudgetStatus`, `searchTransactions`, `exportCsv`, `suggest`.
5. Writes (depends on 3): `scope` param on PUT/DELETE. `this` detaches; `future` ends old repetition and starts a new one; `all` updates template + non-detached. Skip stores tombstone.
6. Lifecycle: account/category/currency deletion checks also scan templates; deleting an account ends its series (incl. transfer destination side); adjustments rejected as repeating.
7. Contract: rule, `occurrenceDate`, detached state, scope in `txBase`, `TransactionInputSchema`, `TransactionSchema`, `serializeTransaction`. Regenerate OpenAPI + api-client.
8. UI (depends on 7): repeat controls after date field in `transaction-form.tsx` (frequency, interval, end date); scope dialog on edit/delete of series occurrence; "skip this one"; repeat badge in `transaction-row.tsx`.
9. Tests: concurrent reads no duplicates; scopes; detach/skip survive bulk edit; 29/30/31 clamping; DST; projections; account deletion; form + scope dialog; e2e create/edit-scope/skip.

## Phase 2 - Groups and owners

1. Routes: `GET/POST /groups`, `GET/PUT/DELETE /groups/{id}`, members (role viewer/editor), `POST /groups/{id}/leave` (admin blocked).
2. Create in one transaction: group, admin membership, `seedOwner()` once. Delete cleans polymorphic data in order: accounts+transactions, categories, currencies, budgets, tags, repetitions, invites, group.
3. Invites: FK `groupId`, invited `role`, optional email binding, expiry, one-time. Extend `acceptInvite()`: existing logged-in user joins, or new user created and joins. Link shown after create; emailed if SMTP (Phase 7).
4. Discovery: `GET /owners` (self, groups, incoming shares, role, capabilities); `POST /users/lookup` exact username/email only.
5. DTOs: owner refs + capabilities on account/category/currency/budget; explicit owner on create and on budget ops.
6. Transfers: write on both accounts; currency/precision valid on both owners; recheck endpoints on edit and delete; keep dedupe.
7. UI: `/groups` list + detail (members, roles, invites, leave, delete); owner picker in account sheet, category/currency settings, budget editor; budget owner switcher.
8. Tests: DB-backed role matrix, invite expiry/replay/identity, leave/delete retention, admin-cannot-leave, cross-owner transfers.

## Phase 3 - Sharing and owner filter (after Phase 2)

1. Routes: `GET /shares`, `PUT/DELETE /shares/{recipientId}`. Reject self-share; validate account ownership; `accountIds=null` = all incl. future.
2. Shared owner-filter schema into `listAccounts`, `listTransactions`, `listCategories`, `listCurrencies`, reports (`accountScope`), `searchTransactions`, `exportCsv`, `suggest`. Empty selection = self only. Selection stored per user, never a grant.
3. Fix `visibleOwners`/`ownerPredicate` so a limited share does not expose the owner's whole category list.
4. Totals grouped by (code, precision); `useCurrencyPrecision` and `CurrencySelect` owner-aware.
5. UI: checkbox dropdown (me, groups, shared owners) beside search; selection in query keys; Sharing section in settings; scope CSV link.
6. Tests: partial shares, non-escalation, empty selection, immediate revocation (reuse `noLeak`/`crossUser` in `permissions.test.ts`).

## Phase 4 - Admin (parallel with 2-3)

1. One-time password-reset link per user (invite token pattern) + reset page.
2. Delete user (rules above).
3. Email field in admin invite form.
4. Login: separate throttled case from 401 invalid credentials.

## Phase 5 - Polish

1. Calendar: daily net row, `1.M` label, inverted today header, back button in day editor, arrow-key grid nav, full-date labels.
2. Budget: sub-rows collapsed by default.
3. Categories: reparent control.
4. Search: `_` keywords in `search.ts` parser and `search-bar.tsx` hints; owner keyword; listbox keyboard handling.
5. Contrast warning for custom earning/expense colors.
6. Shared error/retry state for Statistics, Accounts, Budget; translate API errors client-side.
7. CSV export date-range selector.
8. Performance: SQL aggregates for balances, streamed CSV, narrower query invalidation.
9. Ops: schema-vs-migrations drift check; document CORS stance.

## Phase 6 - Verification

1. Docker build + compose up, token smoke test, image size, healthchecks.
2. Server tests on real PostgreSQL via `TEST_DATABASE_URL` (locks, constraints, concurrent materialization).
3. Playwright projects: mobile, dark mode, Italian; axe check.
4. Manual phone/desktop pass: light/dark, en/it, custom colors.
5. Docs: backup/restore, API versioning policy, licensing.

## Phase 7 - Email, push, offline (after 2-3)

1. SMTP sender (nodemailer) for signup/group invites and reset links; optional, fallback to links. Fix SMTP env comments.
2. Web push: subscriptions API, VAPID env vars, dispatch on insert. Events: shared-account transaction, group invite, group budget exceeded (not to author), recurring reminders. Document HTTPS requirement.
3. Offline: service worker (app shell + read cache), IndexedDB queue for transaction create/edit, other views read-only offline, sync endpoint, last-write-wins by `updatedAt` on group transactions.
