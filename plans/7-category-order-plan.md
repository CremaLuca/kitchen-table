# Plan 7: Category ordering, kind colors, delete confirmation

Goal: in settings, user orders categories manually (frequent on top), expense vs earning clearly distinct via appearance colors, and deletion asks for confirmation.

## Decisions
- Order is shared per owner (user or group).
- Reorder needs `manage` permission (same as delete/reparent).
- Custom order applies in settings, `CategoryPicker`, budget editor.
- Reorder UI: drag-and-drop plus up/down buttons. `@dnd-kit` is a new dependency (none present).
- Colors: `text-expense` / `text-earning` tokens (follow user appearance settings). No hard-coded red/green, no primary.
- Out of scope: personal per-user order, cross-parent drag (reparent stays in edit form), account ordering.

## Phase 1: Server
1. DB: add `sortOrder` integer (not null, default 0) to `categories` in `packages/server/src/db/schema.ts`.
   - Generate: `pnpm --filter @kitchen-table/server exec drizzle-kit generate --name category_sort_order`.
   - Backfill in migration SQL: `row_number()` partitioned by owner_type, owner_id, kind, parent_id, ordered by name.
   - Run `pnpm db:drift`.
2. Service (`packages/server/src/services/categories.ts`):
   - `listCategories` order by kind, `sortOrder`, name, id.
   - `upsertCategory`: new category appended to sibling group (max + 1); reparent appends to new group.
   - New `reorderCategories(ctx, actor, owner, { kind, parentId, ids })`:
     - requires `manage`
     - `ids` must equal exact sibling set (no duplicates, no foreign or system ids)
     - single transaction, `sortOrder` = index
     - bump `updatedAt` only on changed rows
   - System Fees category stays last, not reorderable.
3. API:
   - `POST /api/v1/categories/reorder` in `packages/server/src/http/routes/reference.ts` (body: owner, kind, parentId, ids).
   - Add `sortOrder` to `CategorySchema` (`http/schemas.ts`) and `serializeCategory` (`http/serialize.ts`).
   - Run `pnpm openapi:generate`.

## Phase 2: Web (depends on Phase 1)
4. Data hook: `useReorderCategories` in `apps/web/lib/queries.ts`. Optimistic cache update, rollback on error, `useInvalidateData`.
5. Settings UI (`apps/web/components/settings/categories.tsx`), parallel with 6 and 7:
   - Sortable lists: parents within each kind, children within each parent, via `@dnd-kit/sortable` with keyboard sensor.
   - Up/down icon buttons with aria-labels, shown only when `capabilities.manage`.
   - Section headings `text-expense` / `text-earning`; each row gets colored dot or left border and colored name.
6. Delete confirm:
   - Reuse `apps/web/components/ui/confirm-dialog.tsx` (pattern: `DangerSection` in `group-detail.tsx`).
   - Store category pending deletion; delete only on confirm; keep existing error i18n.
7. Picker and budget:
   - `category-picker.tsx`: keep API order, no local sort.
   - `budget-editor.tsx` (`parents`, `childrenOf`, ~L116): drop `localeCompare`, use `sortOrder`.
8. i18n: add keys to `apps/web/messages/en.json` and `it.json` (move up/down, drag handle, reorder failure, delete dialog title/description/confirm label).

## Phase 3: Tests and verification
9. Server tests, new `packages/server/test/categories.test.ts`: reorder success, editor 403, foreign/duplicate ids, list order, append on create, reparent append, replay.
10. Web tests:
    - New settings categories test modeled on `apps/web/test/groups.test.tsx`: cancel sends no DELETE, confirm sends one DELETE, move triggers reorder, kind color classes applied.
    - Update `budget-editor.test.tsx` and `category-picker.test.tsx` for `sortOrder`.
11. Checks: `pnpm check`, `PW_CHANNEL=msedge pnpm e2e`. Manual: dark mode, custom earning/expense colors, keyboard reorder.
