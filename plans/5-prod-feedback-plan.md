# Plan 5: Prod feedback batch

Seven small changes across web UI, server defaults and one new env var. No DB migration, no OpenAPI change.

## Decisions
- Currencies: seed change applies to new users and groups only. Existing owners keep their lists.
- Invite validity: select applies to group invites and admin instance invites. Options 1, 8, 24, 48 hours. Default 24.
- First weekday: UI-only restriction. Server, DB and domain still accept 0 to 6.
- Accent: runtime env var. PWA icons stay red.

## Steps

### 1. Default currencies USD + EUR
- Reduce `CURRENCY_SEEDS` in `packages/server/src/i18n/defaults.ts` to EUR and USD.
- Update JPY seed assertion in `packages/server/test/auth.test.ts` (~L174): expect exactly EUR and USD.
- Custom currencies in Settings keep working.

### 2. Invite validity select
- Replace free number input with a select (1, 8, 24, 48 hours).
  - `apps/web/components/group-detail.tsx`: `InvitesSection` (state default `'72'` -> `'24'`).
  - `apps/web/components/admin/admin-view.tsx`: invite form (~L217, L281).
- Add en/it option labels in `apps/web/messages/{en,it}.json`.
- `DEFAULT_INVITE_HOURS` 72 -> 24 in `packages/server/src/services/users.ts`.
- Update `apps/web/test/admin.test.tsx` (~L89, expects 72).

### 3. Default role editor
- `apps/web/components/group-detail.tsx`: both `useState<Assignable>('viewer')` (add-member ~L95, invite ~L213) -> `'editor'`.

### 4. Delete group
- `apps/web/components/ui/button.tsx`: add `danger` variant using fixed red `--danger` token in `apps/web/app/globals.css`. Do not reuse `--primary` (becomes env-driven).
- New `apps/web/components/ui/confirm-dialog.tsx`: radix `Dialog`, same pattern as `ui/sheet.tsx`. Cancel + red confirm button.
- `DangerSection` in `group-detail.tsx`: admin delete button red, opens dialog "Are you sure? You will lose everything". Drop inline `confirm` state for delete. Leave flow unchanged.
- Add en/it keys. Update `apps/web/test/groups.test.tsx`.

### 5. First weekday: Monday, Saturday, Sunday
- `apps/web/components/settings/profile.tsx` (~L24): `WEEKDAYS` `[1,2,3,4,5,6,0]` -> `[1,6,0]`.
- Keep a user's current stored value (Tue-Fri) as an extra option to avoid a blank select.

### 6. Theme to Settings
- Remove theme radio group and `themes` array from `apps/web/components/top-bar.tsx`.
- Add `AppearanceSection` in `apps/web/components/settings/` using `useTheme()` and `Select`. Render in `apps/web/app/(app)/settings/page.tsx`.
- Not in `SettingsFields`: reused by admin "defaults for new users"; theme is device-local (localStorage).
- Move `topbar.theme*` i18n keys into `settings`.

### 7. Accent color env var
- Optional `ACCENT_COLOR`, hex `#rrggbb`, regex-validated, invalid ignored. Read at runtime like `apps/web/lib/locale.ts`. Do not call `getRuntime()`.
- New `apps/web/lib/accent.ts` builds CSS:
  - Light: `--primary` = hex; `--primary-foreground` black/white by luminance.
  - Dark: `--primary` = `color-mix(hex 60%, white)`; dark foreground.
- Inject as `<style>` in `apps/web/app/layout.tsx`. `viewport.themeColor` -> `generateViewport()`.
- `apps/web/app/manifest.ts`: `force-dynamic` so `theme_color` follows env.
- Document in `docker-compose.yml` (next to `DEFAULT_LANGUAGE`) and README env list.
- Unit test for `accent.ts`.

## Verification
1. `pnpm check` (lint, typecheck, tests, openapi drift; drift should stay clean).
2. Run web with `ACCENT_COLOR` set and unset. Check buttons, `<meta name="theme-color">`, `/manifest.webmanifest`, light and dark.
3. Manual UI: invite select options, default role editor, delete dialog cancel/confirm, theme switch in Settings, weekday select options.
4. Optional: `PW_CHANNEL=msedge pnpm e2e` (top-bar theme control removed; `e2e/views.spec.ts` system-scheme test should be unaffected).

## Out of scope
- Server-side theme persistence.
- Dynamic icon tinting.
- Migration pruning currencies for existing users.
- Server-side enforcement of weekday or invite-hour values.
- Contrast guarantees for arbitrary accent colors (operator responsibility).
