# Plan 8: Autofill popup for transaction name and tags

Replace the native `<datalist>` in `apps/web/components/autocomplete-input.tsx` with a custom listbox shown above the input (the keyboard covers the area below). Top 10 suggestions, refreshed on every keystroke, previous list kept until a new response arrives. Popup closes on blur, keyboard dismissal and `Escape`.

## Decisions

- Ordering unchanged: names by use count, tags alphabetical.
- Prefix match (current behavior).
- Focused empty field shows the top 10.
- Tags already added as chips are excluded by the server via an `exclude` param.
- Account-type field shares the component and gets the popup too. Its server limit stays 20.
- Out of scope: recency ordering, viewport meta / `interactive-widget` changes.

## Phase 1: Server

1. `packages/server/src/services/suggestions.ts`: limit 10 for `name` and `tag`; `accountType` stays 20.
2. Add optional `exclude: string[]` to `suggest()`. For `tag` only, add `notInArray(tags.name, exclude)`; skip when empty.
3. `packages/server/src/http/routes/reference.ts`: add `exclude: z.string().max(2000).optional()` (comma-separated, like `OwnersQuery`) to `/api/v1/suggestions`; split in the handler.
4. `pnpm openapi:generate` (updates `openapi.json` and `packages/api-client/src/schema.ts`).
5. `packages/server/test/auth.test.ts`, `suggestions` test:
   - 12 names, result capped at 10.
   - `exclude` removes a tag.
   - Empty `q` returns the top 10.

## Phase 2: Web data layer (needs step 4)

6. `apps/web/lib/queries.ts`: `useSuggestions(kind, q, exclude?)`
   - `exclude` in query key and request.
   - `placeholderData: (prev) => prev`.
   - Keep the last successful result in a ref so errors or offline do not blank the list.
   - Keep `staleTime`; `useInvalidateTransactions` already invalidates `suggestions`.
7. Drop `useDebounced` from the component so each keystroke requests.

## Phase 3: Popup UI (needs step 6)

8. `apps/web/lib/hooks.ts`: add a keyboard-dismissed hook using `window.visualViewport`.
   - Record baseline height on focus; "keyboard open" = shrink of more than ~120 px.
   - Fire callback when height returns near baseline (covers Android Back, which does not blur).
   - No-op when `visualViewport` is missing or never shrinks (desktop).
9. Rewrite `AutocompleteInput`, following the combobox pattern of `search-bar.tsx`:
   - `relative` wrapper, inline listbox (no portal; Radix `Dialog` blocks outside interaction).
   - `absolute inset-x-0 bottom-full flex-col-reverse` so the first item is next to the input.
   - `max-h` = space from input top to the visible top of the scroll container (`visualViewport.offsetTop`), `overflow-y-auto`.
   - Open on focus and change. Close on blur, `Escape`, keyboard-dismissed, and after picking a name.
   - Options use `onMouseDown` + `preventDefault` to keep input focus.
   - ArrowUp/Down + Enter with `aria-activedescendant`. Hide when no suggestions.
   - New `onPick(value)` prop.
10. `TagInput`:
    - Pass chip values as `exclude`.
    - `onPick` calls `add()`, clears the draft, keeps the popup open.
    - Verify the existing `onBlur={() => add(draft)}` does not add typed text when a suggestion is tapped.
11. i18n: add `autocomplete.suggestions` aria-label to `apps/web/messages/en.json` and `it.json`.

## Phase 4: Tests

12. `apps/web/test/autocomplete-input.test.tsx` (mock `lib/api` `GET` as in `transaction-repeat.test.tsx`):
    - Popup opens on focus with 10 items.
    - Old list stays while a new request is pending.
    - Closes on blur and on simulated `visualViewport` grow.
    - Picking a name fills the field; picking a tag adds a chip and sends `exclude`.
13. Optional: mobile e2e in `e2e/flows.spec.ts` for open / pick / close. Keyboard cannot be emulated; unit test covers dismissal.

## Verification

1. `pnpm check`.
2. `PW_CHANNEL=msedge pnpm e2e` (axe checks the listbox ARIA).
3. Manual on a real phone (Android Chrome and iOS Safari):
   - Popup above input, not behind keyboard.
   - Updates per keystroke without flicker.
   - Closes on blur, keyboard dismiss, Android Back.

## Risks

- A tag name containing a comma cannot be excluded exactly (`exclude` is comma-separated). Rare.
- If top clipping makes the popup too short on small screens, scroll the field lower in the sheet on focus. Add only if the manual pass shows the problem.
