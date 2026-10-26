# Plan 6: Account type select with "Other" custom type

Account type field becomes a select: six built-in types plus "Other…". "Other…" reveals a text input for a new type. Custom types are derived from existing accounts (no new table). Built-ins are stored as stable keys and translated (en, it).

## Decisions
- No dedicated table. A custom type disappears from the list once no account of that owner uses it.
- Built-ins stored as keys: `cash`, `checking`, `savings`, `investments`, `benefits`, `lending`. Custom types stored as typed.
- A custom type typed as a built-in key or legacy English label (e.g. "Checking account") becomes the built-in.
- Custom types are scoped to the selected owner (user or group), not to every readable account.
- Out of scope: bulk rename/delete of custom types, translating Italian labels typed earlier, CSV changes (export has no account type column).

## Phase 1: Domain
1. Add `packages/domain/src/account-types.ts`: `ACCOUNT_TYPE_KEYS`, `isBuiltinAccountType()`, `normalizeAccountType(input)` (trim; case-insensitive key or legacy English label maps to key; else unchanged). Export from `packages/domain/src/index.ts`. Unit test in `packages/domain/test`.

## Phase 2: Server (depends on 1)
2. `packages/server/src/services/accounts.ts`: `upsertAccount` runs `normalizeAccountType(input.type)` before building `values`. Existing tests sending `'Cash'`/`'Checking'` keep working.
3. `packages/server/src/services/suggestions.ts`: replace `DEFAULT_ACCOUNT_TYPES` with domain keys; `accountType` returns keys plus custom types in use. Update description in `packages/server/src/http/routes/reference.ts` (also note `Account.type` holds keys for built-ins). Update `packages/server/test/auth.test.ts` (~lines 114, 124).
4. Custom migration: `pnpm --filter @kitchen-table/server exec drizzle-kit generate --custom --name account_type_keys`. SQL `UPDATE accounts SET type = key WHERE lower(type)` matches built-in English label or key.
5. `pnpm openapi:generate`. Server test: `Checking account` returns `checking`; custom value kept as typed.

## Phase 3: Web (depends on 1; parallel with 2-5)
6. Messages `apps/web/messages/{en,it}.json`: `accounts.types.{cash,checking,savings,investments,benefits,lending}`, `accounts.typeOther`, `accounts.customType`.
7. New `apps/web/components/account-type-select.tsx`, styled like `CurrencySelect` (`components/money.tsx`).
   - Options: six built-ins (translated), custom types of the selected owner's accounts (from accounts query in `lib/queries.ts`), then "Other…".
   - "Other…" shows `Input` (`maxLength` 50, matches server; current 100 is a mismatch) for the new name.
   - `onChange` emits the final type string, empty until filled.
8. `apps/web/components/account-sheet.tsx`: replace `AutocompleteInput kind="accountType"` with the select; pass `owner`. Existing `type.trim() === ''` save guard blocks empty "Other".
9. `apps/web/components/accounts-view.tsx`: group by raw `a.type`; label = translated for built-in keys, raw otherwise; sort headings by label; section `aria-label` uses label.
10. Remove `'accountType'` from `Kind` in `components/autocomplete-input.tsx` and from `useSuggestions` in `lib/queries.ts`. Endpoint stays for API clients.

## Phase 4: Tests and docs (depends on 2, 3)
11. Web tests:
    - `apps/web/test/render.tsx` (line 54): `type: 'checking'`.
    - `apps/web/test/groups.test.tsx` (line 110): `selectOptions` instead of `user.type` on 'Type'.
    - New `apps/web/test/account-sheet.test.tsx`: select, "Other…" reveal, custom value in PUT body, custom type offered on next open.
12. `e2e/flows.spec.ts` (line 46): `selectOption` instead of `fill('Checking account')`. Add flow: create custom type, find it in a second new account. `field()` helper may need select-label prefix regex.
13. Update `kitchen-table.md` and `PRODUCT_SPEC.md` (Accounts): fixed built-in types plus user-defined types via "Other", per owner, derived from accounts. Run `pnpm check`, then `PW_CHANNEL=msedge pnpm e2e`.

## Verification
1. `pnpm check` green (lint, typecheck, tests, openapi drift).
2. `pnpm db:drift` clean after migration.
3. Manual: create account with "Other" -> "Crypto"; second new account lists "Crypto"; Accounts view groups under "Crypto".
4. Manual: Italian UI shows translated built-in headings and options.

## Open consideration
- API consumers now see keys (e.g. `checking`) in `Account.type`. Document in OpenAPI description (chosen), or add a `typeLabel` field.
