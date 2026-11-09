# Plan 11: Lists, budget period and form UX

Eight changes, mostly web-only. Only the statistics category modal needs a new server endpoint (plus an OpenAPI regeneration).

## Decisions

- Cursor fix is one global CSS rule, not per-component classes.
- Tab from Name: likely cause is Firefox giving a Tab stop to the scrollable suggestion list. Not verified; reproduce in Firefox first.
- Budget period: any period (past and future), month or year depending on `budget.periodicity`, current period by default.
- Account modal: selected month only, includes offline pending items, hides the account name (transfers keep both names).
- Statistics modal: uses the page's from/to range, no month selector.
  - Top-level category click lists it plus all its sub-categories; a sub-category click lists only that sub-category.
  - Same currency and owner filter as the page; keeps the account name in each row (assumption).
  - Fee group rows show the transfer's amount, not the fee (assumption).
- Discard prompt: on X, Esc, backdrop and the Sheet back button; when adding and when editing.
  - Dirty = text-like inputs differ from their initial values (amount, target balance, fee, conversion rate and destination amount, name, notes, tags). Selects and date are ignored.
  - No prompt after save or delete.
  - "Yes" is pre-focused; Esc returns to the transaction modal.
- Type colors: only the selected expense/earning tab is colored; unselected stay neutral. Transfer and conversion keep the primary color.
- Out of scope: pagination of the statistics list, refactoring `DaySheet` onto a shared list component, budget bar colors.

## Phase 1: Quick fixes (web only, parallel steps)

1. `apps/web/app/globals.css`: base rule `button:not(:disabled)`, `[role="tab"]`, `summary` with `cursor: pointer`. Covers account buttons, top-bar filter and menu triggers, statistics presets. Tailwind v4 preflight sets no cursor.
2. `apps/web/components/autocomplete-input.tsx`: `tabIndex={-1}` on the `<ul role="listbox">`.
   - Cause: the scrollable list gets a Tab stop in Firefox; on blur the popup closes, the list unmounts, and focus falls back to the dialog (white border).
   - Test: listbox has `tabindex="-1"`.
3. `apps/web/components/transaction-form.tsx`: selected expense tab `border-expense bg-expense text-background`, selected earning tab the `earning` equivalents. Tokens already follow user settings via `UserPreferences`; `text-background` keeps dark mode readable.

## Phase 2: Accounts view (needs 1 for cursor)

4. `apps/web/components/accounts-view.tsx`: move account settings from the name to a new ghost icon button on the right, using the `Settings` icon (same as the top-bar menu).
5. Adjust icon `SlidersHorizontal` -> `Diff` (lucide 1.61 has no `PlusMinus`). Both buttons side by side, close together, on the right.
6. Account modal:
   - Article `relative`, name is a stretched button (`after:absolute after:inset-0`), icon buttons `relative z-10`: a click anywhere except them opens the modal, keyboard still works.
   - New `components/account-transactions-sheet.tsx`: `Sheet` titled with the account name, month picker on top, `TransactionRow` items newest first. Row tap opens the editor with `back: true`, like `DaySheet`.
   - Month state `YYYY-MM`, default current month in the user's timezone.
7. Extract the month picker (prev button, localized heading, `type="month"` input, next button) from `calendar-view.tsx` into `components/month-picker.tsx`. Reuse in calendar, account modal and budget view.
8. `apps/web/components/transaction-row.tsx`: `hideAccount` prop. Transfers keep both names.
9. Data:
   - `apps/web/lib/queries.ts`: `useTransactions` gets an optional `accountId` (API already supports it); add it to `keys.transactions`.
   - `apps/web/lib/pending.ts`: optional filter in `usePendingOverlay` / `overlayPending` so offline creates for other accounts do not leak in.

## Phase 3: Budget period switch (parallel with 2, uses step 7)

10. `apps/web/components/budget-view.tsx`: period state, default current month or year in the user's timezone per `budget.data.periodicity`.
    - Monthly: shared month picker.
    - Yearly: prev / year / next stepper with a year number input.
    - Pass `${month}-01` or `${year}-01-01` to `useBudgetStatus` (API accepts any date in the period).
    - Reset on owner change (`Loaded` is already keyed by owner).
11. Test in `apps/web/test/budget-view.test.tsx`: prev/next change the requested `date` for monthly and yearly budgets.

## Phase 4: Statistics category modal (server first)

12. Domain, `packages/domain/src/statistics.ts`: extract the per-transaction classification (currency and date filter, `flowOf`, top-level resolution, fee grouping) from `categoryStatistics`. Add `statisticsTransactionIds(...)` returning ids for a kind, category key and optional child.
13. Server:
    - `packages/server/src/services/reports.ts`: `getStatisticsTransactions`, using the same `accountScope`, `currencyKeys` and `loadFlowRecords` as `getStatistics` so the list matches the clicked total. Load and hydrate rows by id with `hydrate`, newest first (`occurredAt` desc, `id` desc), no pagination.
    - `packages/server/src/http/routes/reports.ts`: `GET /api/v1/statistics/transactions` with `currency`, `precision?`, `from`, `to`, `kind` (expense or earning), `categoryId?` (omitted = uncategorized), `owners`.
    - Top-level id returns it plus sub-categories; sub-category id returns only itself; the fees category id maps to `FEES_KEY`.
14. `pnpm openapi:generate`.
15. Web:
    - `queries.ts`: `useStatisticsTransactions`; add its key `'statisticsTransactions'` to `TRANSACTION_DERIVED` so it refreshes after writes.
    - `statistics-view.tsx` `CategoryPie`: row body opens the modal; a separate chevron button expands sub-categories (today the whole row toggles and is `disabled` without children). Child rows become buttons opening the modal for that sub-category.
    - New `components/category-transactions-sheet.tsx`: title with category name and range, no month picker, `TransactionRow` items with account name. Range, currency and owner filter come from the page.
16. Tests:
    - Domain: top-level includes sub-categories, child matches only itself, fees group, uncategorized, list sums to the `categoryStatistics` total.
    - Server: new endpoint in `packages/server/test/reports.test.ts`.

## Phase 5: Discard confirmation (independent)

17. `transaction-form.tsx`: compute `dirty` by comparing text-like inputs to initial values; expose through a `dirtyRef` prop.
18. `transaction-editor.tsx`: `Sheet.onOpenChange(false)` and `onBack` go through a guard. If dirty, show the confirm (`discarding` state) instead of closing. `onDone` (save/delete) closes directly.
19. `components/ui/confirm-dialog.tsx`: optional `autoFocusConfirm` prop focusing the confirm button via `onOpenAutoFocus`. Esc closes only the confirm layer (Radix top layer) and returns to the form.
20. Tests in `apps/web/test/transaction-form.test.tsx`:
    - Clean form closes without a prompt.
    - Filled form prompts on X, Esc and backdrop.
    - "Yes" has focus and discards; Esc keeps the form.
    - Save does not prompt.

## Phase 6: Strings and finish

21. `apps/web/messages/en.json` and `it.json`: account settings label, account modal empty state, budget year picker (previous year, next year, pick year), statistics modal title and empty state, discard title/description/confirm.
22. Update `e2e/flows.spec.ts` and `e2e/views.spec.ts` where they click the account name to open settings.

## Verification

1. `pnpm check` (lint, typecheck, tests, OpenAPI drift).
2. `pnpm e2e`.
3. Manual in Firefox: Tab from Name reaches Notes with no white dialog border; pointer cursor on all listed buttons; discard dialog on X, Esc and backdrop.
4. Manual: budget picker with a monthly and a yearly budget; account modal month switch; statistics modal totals match the clicked row.
