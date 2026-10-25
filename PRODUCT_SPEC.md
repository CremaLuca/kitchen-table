# Product Spec: Expense Tracker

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
Detailed behavior lives in [expense-tracker.md](expense-tracker.md).

In scope (proposed phases, to confirm):
- v1: accounts, expense/earning/transfer/conversion/balance adjustment, categories, calendar view, budget view, statistics, accounts/net worth view, search, CSV export, single-user plus admin-created users, basic public API, i18n (en, it), light/dark
- v2: groups, sharing, repeating transactions, notifications
- v3: offline sync (create/edit transactions)

Out of scope for v1 (decided):
- CSV import
- Receipt attachments
- Expense splitting between members
- Debt/lending tracking
- Currency conversion rates between currencies for totals or net worth

## Key Business Rules
- One owner (user or group) per account; accounts are never transferred
- Hidden accounts are excluded from budgets, statistics, search; included in net worth
- No automatic currency conversion anywhere; totals, budgets, statistics and net worth are per currency
- Balance adjustments (including initial balances) are excluded from budgets, statistics and earnings/expenses sums
- Categories are per owner (user or group), seeded from translated instance defaults
- A category with transactions cannot be deleted
- Days are bucketed in the user's timezone; first day of week is a user setting
- Recurring transactions are generated lazily, with optional end date; edits target one, this-and-future, or all; projected balances go as far as the user's date picker
- Transfers are single-currency; the fee is in that currency
- Deleting an account deletes its transactions permanently; backups are the user's job
- Budgets are monthly or yearly, always starting on the 1st, no rollover
- Budget bar: green below budget, orange from budget to budget x 1.3333, red above
- Notification when an expense pushes a category over budget (not to the author)
- Invite links without email are not bound to anyone
- API uses per-user tokens, no rate limiting
- Offline: create/edit transactions only; conflicts on group data resolved by last update
- PWA features (install, offline, push) require HTTPS, provided by the user's reverse proxy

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

## Open Questions
See the "Open questions" section in [expense-tracker.md](expense-tracker.md).
