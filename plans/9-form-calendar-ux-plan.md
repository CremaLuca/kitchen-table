# Plan 9: Transaction form and calendar UX tweaks

Eight changes from a few days of real use: note preview in rows, form field order and focus, collapsible transfer fee, creation info in the editor, and an aligned calendar totals summary. Creator display needs a new `created_by` column; everything else is web-only.

## Decisions

- Note preview: first 20 characters of `notes` in every transaction row (day modal, search, accounts).
- Tab order on the form: Account -> Amount -> Category -> Name -> Notes -> Save.
  - Tab skips currency, date, tags (input and chip remove buttons), the repeat toggle and the type tabs.
  - Destination account, fee toggle and conversion fields stay in the flow.
- Creator is stored on transactions and on series; generated occurrences inherit it.
  - Existing rows get no creator, so no name is shown for them.
  - The name shows when the account is group-owned or the creator is not the current user.
- Out of scope: back-filling creators for existing transactions, showing the creator in lists.
- Occurrences generated for a repeating transaction show their generation time as "Created".

## Phase 1: Server (creator)

1. `packages/server/src/db/schema.ts`: nullable `createdBy` (user FK, `onDelete: set null`) on `transactions` and `repetitions`.
2. Migration 0004: `pnpm --filter @kitchen-table/server exec drizzle-kit generate --name transaction_created_by`. Needs 1.
3. `services/transactions.ts`: `upsertTransaction` sets `createdBy: actor.userId` on insert (covers the route and `services/sync.ts`) and passes it to `createSeries`.
4. `services/series.ts`: `createSeries` takes `createdBy`; the `editSeries` split insert copies `p.rep.createdBy`.
5. `services/recurrence.ts`: `materializeSeries` rows get `createdBy: rep.createdBy`.
6. `hydrate`: join `user`, add `creator: { id, username }` to `TransactionDto`. Check whether `username` can be null; fall back to `name`.
7. `http/schemas.ts` and `http/serialize.ts`: add nullable `createdBy` to `TransactionSchema` and `serializeTransaction`.
8. `pnpm openapi:generate` (updates `openapi.json` and the api-client schema).
9. Server tests: creator set on create, inherited by occurrences, null after the user is deleted.

Steps 3-7 can run in parallel after 1; 8 and 9 come last.

## Phase 2: Transaction form (`apps/web/components/transaction-form.tsx`)

10. Date becomes the first field, directly after the type tabs.
11. `autoFocus` on the Account `Select`. Radix `FocusScope` skips its default focus when focus is already inside the dialog. If lint rejects `autoFocus`, use a ref and effect.
12. `tabIndex={-1}` on the currency select, date input, repeat toggle and tag controls.
    - `AutocompleteInput` and `TagInput` in `autocomplete-input.tsx` need a `tabIndex` prop, passed to the input and the chip remove buttons.
    - Harmless on touch devices.
13. Transfer fee collapsible, same pattern as repeat:
    - `feeOpen` state starts as `Boolean(transaction?.fee && BigInt(transaction.fee) > 0n)`.
    - Toggle button with chevrons and `aria-expanded`.
    - Field `hidden` when collapsed, so the value is kept.
    - Collapsed toggle shows the fee amount when non-zero.
14. Grey footer (`text-xs text-muted-foreground`) below the action buttons, edits only.
    - "Created {date}" in the user's timezone and locale.
    - Adds "by {username}" when `createdBy` is set and the account is group-owned or the creator differs from `useMe()`.
    - Hidden for `pending === 'new'` (only has a queue time).
15. i18n in `apps/web/messages/en.json` and `it.json` under `transaction`: created, created-by, fee toggle.

## Phase 3: Row note (`apps/web/components/transaction-row.tsx`)

16. Show `tx.notes` cut to 20 characters plus an ellipsis, as a third truncated muted line or appended to the subtitle. Parallel with Phase 2.

## Phase 4: Calendar totals (`apps/web/components/calendar-view.tsx`, `Totals`)

17. `lib/money.ts`: add `formatMoneyParts` returning `{ number, currency }`; `formatMoney` reuses it. `Money` gets a split rendering mode.
18. Replace the table with three equal columns (`grid-cols-3`).
    - Each column has a centered header and one `grid grid-cols-[auto_auto] justify-center gap-x-1` holding all its rows.
    - Numbers `text-right`, currency codes `text-left`: shared column widths put the gap between number and currency at the same x in every row.
    - Keep the earning/expense tones.
19. Wrapper becomes `role="group"` with the `totals` aria-label (no table semantics any more).
    - Update `apps/web/test/calendar.test.tsx` (`getByRole('table', { name: 'Monthly totals' })`, ~L94) and `e2e/flows.spec.ts` (~L148).
    - Text assertions like "1,500.00 EUR" may need a matcher that ignores the split spans.

## Phase 5: Tests

20. Update `Transaction` fixtures in `apps/web/test/transaction-repeat.test.tsx` and `apps/web/test/pending.test.ts` for `createdBy`.
21. `transaction-form` tests:
    - date is the first field
    - account is focused on open
    - fee collapsed for a new transfer, open for an edit with non-zero fee
    - creator line shown or hidden per the rules above
22. Row test for the 20-character note truncation.

## Verification

1. `pnpm check` (lint, typecheck, tests, OpenAPI drift).
2. `pnpm --filter @kitchen-table/web exec vitest run` for form, row and calendar tests.
3. `pnpm e2e` (calendar totals e2e changes in step 19).
4. Manual, desktop: open the editor (account focused), Tab through the fields in the order above.
5. Manual, ~360px viewport: totals columns do not overflow with large amounts.
