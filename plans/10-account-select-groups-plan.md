# Plan 10: Group accounts by type in transaction account selects

Account selects in the transaction form show native `<optgroup>` headers per account type, in spec order. Web and domain only: the API already returns `type` and `createdAt`, so no OpenAPI or migration change.

## Decisions

- Group order: spec order (cash, checking, savings, investments, benefits, lending), then custom types A->Z.
- Inside a group: creation order (`createdAt`, `id` as tiebreak). The API returns `type, name`, so the client sorts.
- Same type from different owners merges under one header.
- Accounts view: type group order switches to the same spec order; account order inside a group stays by name.
- Out of scope: budget editor and sharing checkbox lists, server ordering, custom (non-native) listbox.
- Caveat: native `<optgroup>` labels are bold on desktop Chrome, Edge and Firefox. Android and iOS render their own picker and may not show bold.

## Phase 1: Domain

1. `packages/domain/src/account-types.ts`: add `compareAccountTypes(a, b)`.
   - Built-ins by `ACCOUNT_TYPE_KEYS` index.
   - Custom types after built-ins, `localeCompare`.
2. Unit test in `packages/domain/test`: built-in order, custom after built-ins, custom A->Z.

## Phase 2: Web

3. Grouping component (needs 1): `AccountSelect` in `apps/web/components` (in `account-type-select.tsx` or a new file).
   - Buckets accounts by `type`, orders buckets with `compareAccountTypes`, sorts each bucket by `createdAt` then `id`.
   - Renders an `<optgroup label>` per bucket, label from `useAccountTypeLabel()`.
   - Keeps the leading empty `<option>`.
4. `apps/web/components/transaction-form.tsx` (needs 3): use it for the "Account" select (~line 368) and the "To account" select (~line 380).
   - "To account" keeps the filter excluding the source account.
   - The `visible` filter stays, so an edited hidden or read-only account is still listed.
5. `apps/web/components/accounts-view.tsx` (parallel with 4): replace the translated-label sort of `types` (~line 41) with `compareAccountTypes`.

## Phase 3: Tests and verification

6. `apps/web/test/transaction-form.test.tsx`: assert optgroup order, custom type placement, creation order inside a group, and "To account" grouping.
   - Existing `selectOptions(..., 'Main')` calls and e2e `selectOption({ label })` calls keep working with optgroups.
7. `pnpm check`.
8. `PW_CHANNEL=msedge pnpm e2e` (account picking in `e2e/flows.spec.ts`).
9. Manual pass: desktop Chrome and a phone, with built-in types, a custom type and two owners.
