# Kitchen table

Kitchen table is a web-based self-hosted multi-user application to track multi-currency monetary expenses, budgets and assets; it is intended for household finance tracking for single users, couples and families. Expected at most 5 users per instance, median of 1.

## Accounts

Accounts are sources and/or destination of monetary transactions. An account has:

* Name
* Type (Cash, Checking account, Savings, Investments, Benefits, Lending; or "Other…" for a user-defined type, kept per owner and derived from existing accounts)
* Description
* Default currency
* Hidden

A “hidden” account won’t be considered for budgets, statistics and searches, only for net worth/assets. “Type” is only descriptive, used to group accounts together.

New accounts can be created with an initial balance, which is stored as a “balance adjustment” transaction (see Transactions) at the current time.

An account balance can be negative.

Deleting an account permanently deletes all its transactions (no archive, no undo). Users are responsible for their own backups.

## Transactions

Every transaction has properties:

* Datetime (default now)
* Currency (default account default)
* Amount
* Name (auto-completable)
* Notes
* Tags (auto-completable)

All transactions are editable at all times. Datetime is an absolute timestamp stored with timezone and shown in current tz info on the UI. Which day a transaction belongs to (calendar, budgets, “today”) is computed in the user’s timezone setting, not the browser’s.

### Expense

An “expense” is a transaction of money from a registered account to outside. The transaction has additional properties:

* Source account (selectable from list)
* (Expense )category (selectable from list)
* (Expense )sub-category (selectable from list)

In the UI the amount is a positive value; expenses and earnings may also be zero.

### Earning

An “earning” is an addition of money to a registered account. The transaction has additional properties:

* Destination account (selectable from list)
* (Earning )category (selectable from list)

### Transfer

A “transfer” is a transaction from a registered account to another registered account, in a single currency: transfers between different currencies are not allowed (use a currency conversion inside one account instead). A transfer may include transfer costs that are “lost” during the transaction, expressed in the same currency as the transfer. The transaction has additional properties:

* Source account (selectable from list)
* Destination account (selectable from list)

The “fee” paid in the transfer costs is categorized in its own “fees” category (that cannot be edited, deleted, hidden or anything).

### Balance adjustment

A “balance adjustment” sets the balance of an account (in one currency) to a given value at a given time by recording the signed difference. It is used for reconciliation and for initial balances. It has no category, and is excluded from budgets, statistics and the monthly earnings/expenses sums. It still counts in account balances and net worth.

### Currencies

Every account may hold one (main) currency and other currencies. The main currency defines the default selected currency when adding a transaction, no other conversions are applied automatically.

A user may define their own currency (eg. italian “buoni pasto”), with custom precision (eg. bitcoin 10 decimals, buoni pasto 0 decimals, 100 argentine pesos).

#### Currency conversion

A “currency conversion” is a transaction inside the same account that converts an amount of money in one currency to another currency at a specified rate. The transaction has additional properties:

* Account (selectable from list)
* Source amount
* Rate
* Destination amount

Rate and destination amount are computed from each other and must always be synchronized. Only “destination amount” is stored in the database, the rate must be computed. Rate is defined as destination currency units per one source currency unit. Editing the source amount should recompute the destination amount using the filled rate.

### Repeating transactions

Any of the transactions can be set to repeat every day, week, month, year; the repetition has an optional “end date” after which the repetition is disabled. Without an end date it repeats indefinitely.

Occurrences are generated lazily (no cron): the server materializes them as transactions on demand, up to the furthest date requested (calendar month shown, projected-balance date picker), whenever data is read or written. A repetition is a “repetition” entity; its occurrences stay linked to it.

Editing a repeating transaction asks the user which occurrences to change: only this one, this and future ones, or all since creation. Occurrences edited individually are detached and are not overwritten by later bulk edits. A single occurrence can be skipped (deleted) without ending the series. Balance adjustments cannot repeat.

Generation horizon: reads that name an end date generate up to it (at most 10 years ahead); reads without an end date (list, search, export) generate up to one year ahead of today.

Account balances should show both current balance and projected balances separately.

If a recurrence is set on the 29, 30 or 31 and the month does not have that, use the last day of the month.

Projected balances are computed up to the date the user picks in a date picker, as far in the future as they like.

### Categories

Earnings and expenses can be categorized with categories, they are only used in visualization and grouping. Categories are owned per owner: every user and every group has its own category list, seeded from the instance defaults (translated) at creation. A category with at least one transaction cannot be deleted. A transaction can be uncategorized.

## Groups

Users can be part of one or more groups. Groups can be the owner of accounts and a budget. Users can add transfer transactions from and to their own personal accounts.

The creator of the group is the administrator, other joining users may have reading or editing permissions. A user may be invited to a group via email with a one-time limited-validity join URL that can be only used by them and is also shown after the invite is created (a deployment may not have an email server setup). Editing permissions allow to create new transactions, modify budgets, edit accounts, but not invite and remove members or edit their permissions.

A user can decide whether to see its transactions together with a group’s transactions with a check-box selection.

When a user leaves a group, its transactions are kept. An administrator cannot leave a group, it can only delete it. All accounts and transactions are deleted when a group is deleted.

It is possible to use a search keyword in the search bar to filter a user’s transactions.

## Expense budgets

A user or a group can define monthly or yearly expense budgets based on categories (and sub-categories, with an amount <= of the one to the relative parent category). A global all-categories budget can also be defined. A different budget amount must be defined for different currencies.

Every owner (user and group) may only have one associated budget with one periodicity (yearly or monthly). Periods always start on the 1st (of the month, or 1 January for yearly); no rollover.

A budget can choose to include only some (non-hidden) accounts, by default “all”. If a new account is created and something different than “all” is selected the new account must be manually added to the budget by the user.

## Sharing

A user can decide to share (read-only) the transactions of all or some of its accounts with another user. A user can decide if they want to see the other users’ transaction mixed with their own using the same checkbox select that also contains groups.

Accounts cannot be transferred between users or groups, each account only has one owner (user or group).

Users should not be allowed to discover other users unless they know their username or email address.

## Implementation

### Users

At first only the administration user is created (env vars username and password), they can create new users and invite them (email + one-time limited-validity URL). New users can decide their name and must set a password at first access.

There is only one app-administrator user (the creator of a group is likewise its only administrator; no transfer).

The administrator can create a one-time password-reset link for a user (no email needed) and can delete a user: the user's personal data is deleted, memberships are removed, transactions in groups are kept.

Email is not required for a user, username and password are.

### Views

The default main view is the monthly calendar view. Users may decide to set another view as default in their own settings.

Views are (android-like) tabs.

#### Monthly calendar view

The monthly calendar view has 6 rows, one per week, and 7 columns, one per day of the week. The first row starts with the week when there is at least one day of the current month. The sixth row may be exclusively next month’s row. Every row starts on the user’s configured first day of the week (default monday).

A header with three colums shows the sum of the earnings, the sum of the expenses and the total, one row per currency (no currency if only one is used).

A thin header shows three-char days of the week. Days not in the current month are greyed out from the view. A month selector “{month name} {year}” lets the user choose the visualized month. Left-right arrows around the month allows to move between adjacent months. Swiping left-right will change to next/previous month.

Every cell contains the day of the month (but with “1.{month number}” only in the first cell of the month) on top left, a row for the daily sum of earnings in green, a row for the daily sum of expenses in red and if both rows are present a row in white with the (signed) sum of the two. Current date has an inverted colored “header” bar with the number (in dark mode, a light header with black day of the month).

When a day is selected, a modal shows the list of transactions ordered by time. If a transaction is pressed the modal shows the editable transaction details with a back button and a “save” button.  
On the daily transactions list the “+” button disappears and a “+” row appears at the bottom of the transactions to add a new one.

#### Budget view

The budget view shows a row per-category, with a first row showing the total. If a category has a budget defined for a relative sub-category, it is collapsed (by default) and expandable to show sub-rows.

Each row shows the numeric budget (for the category) and a colored bar of the current expense sum, with the value on the bottom left and the remaining budget on the bottom right. The bar  contains a vertical bar at the 75% that represents the budget. The current expense sum value on the bottom right of the bar is green if below budget, orange from the budget up to budget × 1.3333 (the full bar), and red above that. eg. the budget amount is 300$, the bar is 400$ (= 300 \* 1.33333333) long and the bar at 75% shows the 300$ budget.

Transactions in a future day are not included in the expenses count, today’s transactions are all included, no matter the time.

#### Statistics view

Shows two pie charts, one for earnings and one for expenses, showing sum of transactions by category (collapsed with sub-categories, if any) in the selected time frame. Only one currency is charted at a time, chosen with a currency selector (no conversion between currencies). Balance adjustments are excluded; transfer fees are included under “Fees”. By default the selected time frame is the current month up until today, changeable with a time-picker with two dates and default “this week, last 7 days, this month, last 30 days, this year, last 365 days” selections.

#### Accounts / net worth view

Lists accounts grouped by type, with current and projected balance per currency. Net worth is shown as one total per currency; there is no conversion between currencies. Hidden accounts are included here.

#### Add transaction

At (almost) all times a “+” red round button on bottom right (android-like) can be used to create a new transaction. When pressed it opens a modal to enter an expense/earning/transfer/conversion (tabs with expense pre-selected) and the required fields, and a “Save” button.

#### Search

At all times it is possible to use a top search bar that when focused it reveals the usable keywords (eg. “_note: a transaction” searches transaction that have “a transaction” in the note field). By default when no keyword is defined all fields are searched. “a transaction _type: earning” filters earnings and searches “a transaction” in all other fields.

### Deployment

* One application container (may contain multiple technologies, don’t care), one PostgreSQL database container
* No https support or reverse proxy, let the user its own deployment. Document that PWA install, offline mode and push notifications require HTTPS (localhost excepted), so a reverse proxy is needed for them.
* Deployment configuration (database, initial admin, default language, public URL, email server, log level, etc) exclusively through env vars
* Example `docker-compose.yml` file with env vars, no extra `.env` file

### Export

Transactions can be exported to CSV on a single table. The column “Source account” is used for expenses and transfers, the column “Destination account” is used for earnings and transfers. A currency conversion is a transfer with the same source and destination account but different source currency and destination currency. A balance adjustment has type `adjustment` and its signed amount in the source columns. The last column, `owner`, is the name of the user or group that owns the account.

### Import

The file produced by the export can be imported again (Settings), into the owner named in the `owner` column or, when empty or missing, into the owner chosen in the form. Rows are checked one by one: valid rows are imported, the others are reported with their row number (the header is row 1) and a reason. A preview shows the same report without writing anything.

* Accounts, categories, sub-categories, currencies and tags that do not exist for the owner are created (accounts as cash accounts in the row currency). Names match exactly, ignoring case; a name that matches several items fails the row. The system Fees category is never created or assigned.
* A row identical to an existing transaction (owner, account, type, date and time, amount, currency, name) is skipped, unless the user asks to import duplicates.
* Dates are ISO instants, or a plain date or date-time read in the user's timezone. Rows import as one-off transactions; the file has no recurrence.
* Limits: 5 MB and 10,000 rows.
* Shared owners get one summary notification per import instead of one per row; group budgets are checked once after the import.

### APIs

The application should expose APIs to integrate with custom implementations of the frontend by other users. Authentication uses per-user API tokens. No rate limiting: usage is expected to be internal and fair.

### Notifications

* Recurring expenses (scheduled locally, refreshed when edits)
* New transactions in shared accounts
* Group invitations
* Group budget exceeded: when an expense pushes a category over its budget (not sent to the user who added the transaction)

Notifications are not produced by a cron-worker but sent by the server when transactions (created or edited) or invites are written; the one exception is the recurring-expense reminder, run by an hourly in-process job.

### Other

* Web-application is a PWA that can receive notifications, it should work offline and sync when back online, use last-update to resolve conflicts on group transactions. Offline scope: creating, editing and deleting transactions; everything else is read-only offline.
* Per-user settings include timezone and first day of the week (the UI offers Monday, Saturday or Sunday)
* User can customize earning color (default green), expense color (default red)
* Administrator can customize all default settings for new users: default settings are copied when a new user is created so that they don’t change.
* Only one-level hierarchy of sub-categories
* Light/dark mode support
* Multi-language support, i18n, default language selectable by env var, translated in english and italian, user can choose their preferred language
* Email server requirement is optional

## Open questions

* Custom currency ownership (user, group, instance) and precision changes: decided, per owner; precision is locked once used (see PRODUCT_SPEC.md)
* Deleting an account that is part of transfers: decided, the transfers are deleted too and the other account's balance changes
* Group/user invite link without email is not bound to anyone: first person to use it wins (limited validity mitigates)
* Group admin transfer: decided, none. User deletion and password reset without email: decided (see Users)
* Sharing revocation: decided, access disappears on the next request, no copies. Per-type notification preferences still open
* API docs/versioning: OpenAPI document under `/api/v1/openapi.json`; versioning policy still open
* Search keyword list: decided, written `_name:`, `_note:`, `_tag:`, `_type:`, `_account:`, `_category:`, `_amount:`, `_date:`, `_currency:` (no legacy form without underscore)
* Sync details: client IDs, deletions, clock skew, conflicts on personal data
* Backup/restore guidance, licensing, project name
* Out of v1 by decision: receipts, expense splitting, debt tracking