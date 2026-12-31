# Kitchen table

Self-hosted, multi-user, multi-currency expense tracker. Product behavior: [kitchen-table.md](kitchen-table.md), decisions: [PRODUCT_SPEC.md](PRODUCT_SPEC.md), build plan: [plans/1-starting-plan.md](plans/1-starting-plan.md).

Status: backend (domain, server, REST API, generated client) and the web UI (calendar, budget, statistics, accounts, search, settings, groups, admin) are implemented, including recurrence, groups, sharing with the owner filter, admin tools, optional email, web push notifications and offline use. Docker, a real PostgreSQL run and a manual device pass are the remaining checks, see [plans/4-next-plan.md](plans/4-next-plan.md).

## Screenshots

Representative views from a local run populated with imported transactions:

| Calendar | Budget | Statistics |
| --- | --- | --- |
| ![Calendar view](screenshots/calendar.png) | ![Budget view](screenshots/budget.png) | ![Statistics view](screenshots/statistics.png) |

## Layout

| Path                  | Role                                                                 |
| --------------------- | -------------------------------------------------------------------- |
| `packages/domain`     | Pure TypeScript rules: money, conversion, balances, budgets, ...     |
| `packages/server`     | Drizzle schema, services, Better Auth, Hono REST API                 |
| `packages/api-client` | Typed client generated from `openapi.json`                           |
| `apps/web`            | Next.js UI (client-rendered, PWA manifest); mounts the Hono app at `/api` |

Lint rules enforce the imports between these layers.

## Deploy with Docker

Requirements: Docker Engine with the Compose plugin, Git, and `openssl` to generate secrets. The Compose deployment builds the app from this checkout and runs it alongside PostgreSQL 17; it does not depend on a published image.

1. Clone the repository and enter its directory.
2. Copy the example configuration: `cp .env.example .env`.
3. Edit `.env`: set `ADMIN_PASSWORD` and `BETTER_AUTH_SECRET`. Generate an auth secret with `openssl rand -hex 32`. The admin password must be at least 8 characters and the auth secret at least 32 characters. Choose a strong, unique admin password.
4. Set `PUBLIC_URL` to the exact public origin, including scheme and port if needed. The example uses `http://localhost:3928`. The Compose file exposes port 3928 on all host interfaces; adjust its port mapping if needed.
5. Run `make run` (or `docker compose up --build`). Visit `PUBLIC_URL` and sign in with the configured admin username and password.

**Before production:** the Compose example uses the fixed database password `postgres`. Replace it with a strong, unique password in both the database configuration and the app's `DATABASE_URL` in [docker-compose.yml](docker-compose.yml); use a URL-safe value such as the output of `openssl rand -hex 32`. Keep your deployment configuration private. PostgreSQL initializes its password only when the data volume is first created; changing it later also requires updating the existing database role.

Keep `.env` private and backed up securely; it is ignored by Git and excluded from the Docker build context. Compose reads it for interpolation, and shell environment variables take precedence. Quote values as needed using Compose's `.env` syntax; in particular, a literal `#` in `ACCENT_COLOR` needs quotes. See [.env.example](.env.example) for optional settings. The initial admin account is not changed by editing `.env` after first startup; change it in the app as appropriate. Do not remove the `db-data` volume unless you intend to delete the database.

The app speaks plain HTTP. For deployment beyond localhost, put a reverse proxy with TLS in front of it and forward requests to the configured host port. PWA install, offline mode and push notifications need HTTPS (localhost excepted). Run a single app instance: the reminder job runs inside the app process hourly.

## OIDC sign-in

Optionally configure one OpenID Connect provider alongside username/password sign-in. Providers that implement standard OIDC discovery, authorization code with PKCE, signed ID tokens and the `openid`, `email`, and `profile` scopes can be used; OAuth2-only providers are not supported. Keycloak, Authentik, Authelia and other self-hosted OIDC servers may be configured this way; provider-specific interoperability depends on their settings.

For example, in Keycloak create a confidential OpenID Connect client with standard authorization code flow and PKCE enabled. Configure:

- Valid redirect URI: `https://table.example.com/api/auth/callback/keycloak` (replace the origin with `AUTH_BASE_URL`, or `PUBLIC_URL` when `AUTH_BASE_URL` is unset, and `keycloak` with `OIDC_ID`).
- Valid post-logout redirect URI: `https://table.example.com/login` (replace the origin with `PUBLIC_URL`).
- The ID token must include a stable subject, an email address, and `email_verified` when the provider has verified it. The issuer must match the discovery document and ID token exactly.

Set all five variables in `.env`, using the actual realm issuer and client secret:

```dotenv
OIDC_ID=keycloak
OIDC_NAME=Keycloak
OIDC_ISSUER=https://sso.example.com/realms/home
OIDC_CLIENT_ID=kitchen-table
OIDC_CLIENT_SECRET=replace-with-client-secret
```

Restart the app. Keep the secret private and use HTTPS for the app and identity provider in production. The server must be able to reach the issuer's discovery, token and JWKS endpoints. `OIDC_ID` is a stable lowercase identifier containing letters, digits, `_` or `-`; `OIDC_NAME` is shown on the login button. All five variables must be present, or all unset to disable OIDC. Do not change the provider ID or issuer casually: identity associations use the provider ID, issuer and subject, and changing the identity source can prevent existing users from signing in.

**Trust and access:** anyone who can authenticate with the configured provider and has an email address can create a non-admin account, including when group-invite signup is disabled. A provider-verified email automatically links to an existing account with the same email, even if the local email was never verified, including an administrator's account. Configure only a provider you trust to verify and control email addresses; a false verification claim can grant access to existing financial data. Unverified provider emails may create accounts when unique, but cannot automatically link to existing accounts. Provider-only accounts do not have a local password. Existing local credentials continue to work.

Logging out clears the local session and offline data and, for an OIDC session, redirects to the provider's end-session endpoint when available. That can also sign the user out of other applications using the provider. If the endpoint is unavailable, or the session predates this feature, logout is local only. Disabling the provider does not delete accounts or invalidate existing local sessions.

## Upgrading

Read [CHANGELOG.md](CHANGELOG.md) first, then, from your checkout:

1. Back up the database (see [Backup and restore](#backup-and-restore)) and note the current commit with `git rev-parse HEAD`.
2. If you edited tracked files, such as the database password in [docker-compose.yml](docker-compose.yml), set the changes aside with `git stash`.
3. Run `git pull`.
4. If you stashed changes, run `git stash pop` and resolve any conflict. Check that your password and port mapping are still there.
5. Run `make run` (or `docker compose up --build`). Database migrations are applied at startup.

New settings are optional and keep the previous behaviour when unset. Migrations only go forward: to roll back, check out the commit you noted and restore the backup taken before the upgrade.

## Email, push notifications and offline

- **Email** (optional): set `SMTP_HOST` (plus `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`). Invite links that carry an email address and password reset links are then also emailed. Links are always returned to the sender too, and a failing mail server never blocks the request. Users created without an email have a placeholder address and receive nothing.
- **Push** (optional): after installing development dependencies, generate keys with `pnpm --filter @kitchen-table/server exec web-push generate-vapid-keys` and set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (and `VAPID_SUBJECT`, default `PUBLIC_URL`). Users turn it on per device in Settings. Events: a transaction added to a shared or group account (not to its author), a group invite for an existing user, a group budget limit crossed (not to the author) and a reminder the day before a repeating transaction. Without keys the same events still fill the notification list in Settings. Push needs HTTPS. Subscriptions the push service reports as gone are dropped automatically.
- **Offline**: a service worker caches the app shell and the data you read, so views stay readable without a connection. Creating or editing a transaction offline queues it in IndexedDB and replays it through `POST /api/v1/sync/transactions` when the connection returns. A queued edit to a group transaction that someone changed in the meantime wins only if it was made later (last write wins by `updatedAt`); on a personal transaction it is reported as a conflict and the stored version stays. Everything else (accounts, budgets, deleting) is read-only offline. Logging out clears the cached data and the queue.

## Backup and restore

All data lives in PostgreSQL; the app container is stateless. Keep `BETTER_AUTH_SECRET` with the backup: without it sessions and API keys stop working.

```sh
# backup (custom format, restorable with pg_restore)
docker compose exec -T db pg_dump -U kitchen_table -Fc kitchen_table > kitchen-table.dump

# restore into an empty database, then start the app (it applies any newer migrations)
docker compose stop app
docker compose exec -T db dropdb -U kitchen_table kitchen_table
docker compose exec -T db createdb -U kitchen_table kitchen_table
docker compose exec -T db pg_restore -U kitchen_table -d kitchen_table --no-owner < kitchen-table.dump
docker compose start app
```

Restore a dump taken from the same or an older version of the app. A CSV export (Settings) is a convenience copy of transactions, not a full backup.

## API stability

The REST API lives under `/api/v1`. Within v1 changes are additive: new routes, optional request fields and new response fields. Clients must ignore response fields they do not know. Removing or renaming a field, changing a type or tightening validation needs a new major path (`/api/v2`), with v1 kept for at least one release after v2 ships. [openapi.json](openapi.json) is the contract and `pnpm check` fails when it drifts from the code.

## Browser access and CORS

The API sends no CORS headers: the web app and the API share one origin, and cookie-authenticated writes are rejected when the `Origin` header does not match `PUBLIC_URL`. Scripts and servers use bearer API keys, which do not depend on CORS. Calling the API from another website in a browser is not supported; put such a client behind the same reverse proxy if you need it.

## Licenses

The project has no license file yet, so all rights are reserved until the owner picks one. Production dependencies are permissive (about 216 MIT, 21 ISC, 12 Apache-2.0, a few BSD) with two exceptions: `web-push` and `lightningcss` are MPL-2.0 (file-level copyleft, used unmodified), and the prebuilt `sharp` libvips binaries are LGPL-3.0-or-later (shipped as separate dynamic libraries). Re-check with `pnpm --filter @kitchen-table/web --filter @kitchen-table/server licenses list --prod` before publishing images.

## Use the API

Log in (`POST /api/auth/sign-in/username`), create a key with `POST /api/v1/api-keys`, then:

```sh
curl http://localhost:3000/api/v1/accounts -H 'Authorization: Bearer mm_...'
```

The OpenAPI document is committed as [openapi.json](openapi.json) and served at `/api/v1/openapi.json`. Amounts are integer strings in minor units plus a currency code; timestamps are ISO 8601 with offset; writes are `PUT` by client-generated UUID and need the last-read `updatedAt` to change an existing row.

## Develop

Requirements: Node.js 22 or newer with npm, plus Docker and Compose for the container workflow. Make uses `npx` to run pnpm 12.15.0 (the version pinned in [package.json](package.json)), downloading it if necessary; it does not require a global pnpm installation. To run the `pnpm` commands below directly, enable Corepack or otherwise install that version. Docker is optional for tests, but a PostgreSQL server is required to run the app outside Docker.

```sh
make deps             # install workspace dependencies from the lockfile
make help             # list Make targets
make build            # build the web application
make check            # lint, typecheck, tests and drift checks
make test             # unit and integration tests
make e2e              # build and run Playwright flows
make clean            # remove build/test output, not dependencies or database data
```

For a local development server, create a PostgreSQL database and export its connection URL and the required app settings in your shell. For example, with a local database named `kitchen_table`:

```sh
export DATABASE_URL='postgres://USER:PASSWORD@localhost:5432/kitchen_table'
export ADMIN_USERNAME=admin
export ADMIN_PASSWORD='a-local-dev-password'
export BETTER_AUTH_SECRET='a-local-development-secret-at-least-32-characters'
export PUBLIC_URL='http://localhost:3000'
make dev
```

Replace the database credentials with your own, URL-encoding special characters as needed. The web server listens on port 3000 by default; migrations and admin bootstrap run on startup. These example credentials are for local development only. Alternatively, `make build` followed by `make start` runs the production build locally with the same environment. `make run` is the separate Docker Compose workflow described above. Override command names if needed, e.g. `make check PNPM=/path/to/pnpm` or `make run DOCKER_COMPOSE='docker compose'`.

Other useful commands:

```sh
pnpm check            # lint, typecheck, tests (incl. web component tests), OpenAPI and DB schema drift checks
pnpm e2e              # builds the web app, then Playwright flows against a PGlite socket server
pnpm openapi:generate # after changing routes or schemas; commit openapi.json
pnpm db:generate      # after changing the Drizzle schema; commit packages/server/drizzle
pnpm db:drift         # fails when schema.ts needs a migration that was not generated
pnpm db:migrate       # needs DATABASE_URL
pnpm hooks:install    # optional pre-push hook that runs pnpm check
```

Server tests start one Postgres container per run (Testcontainers, needs Docker) with one database per test file. Set `TEST_DATABASE_URL` to use an existing server instead (needs rights to create databases); that is how locks, constraints and concurrent materialization are exercised on real PostgreSQL. Without either, they fall back to in-process PGlite. `packages/server/scripts/pglite-server.ts` serves an in-memory PGlite over the Postgres protocol for disposable local testing; its data is lost when it stops.

`pnpm e2e` needs a Chromium: run `pnpm exec playwright install chromium`, or set `PW_CHANNEL=msedge` (or `chrome`) to use an installed browser. It runs the flows on desktop, then re-opens every main view on a phone viewport, in dark mode and in Italian with an axe accessibility check (`e2e/views.spec.ts`). It is not part of `pnpm check` or the pre-push hook.

## Configuration

App configuration is through environment variables. For Compose, set these in `.env` using [.env.example](.env.example); the database URL and host port are set in [docker-compose.yml](docker-compose.yml). For a local process set `DATABASE_URL` directly.

| Variables | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection URL; required outside Compose. |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_NAME`, `ADMIN_EMAIL` | Initial administrator; username and password are required, name and email optional. |
| `PUBLIC_URL`, `AUTH_BASE_URL` | Public origin for links and origin checks; auth URL defaults to `PUBLIC_URL`. |
| `BETTER_AUTH_SECRET` | Required auth secret, at least 32 characters. |
| `OIDC_ID`, `OIDC_NAME`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | Optional single OIDC provider; set all five together. See [OIDC sign-in](#oidc-sign-in). |
| `DEFAULT_LANGUAGE`, `ACCENT_COLOR` | Default language (`en` or `it`) and optional `#rrggbb` theme color. |
| `APP_NAME` | Name shown in the browser, the installed app and emails (`Kitchen table` by default). |
| `DEFAULT_CURRENCIES` | Comma-separated ISO 4217 codes seeded for users and groups created from now on; the first is preselected for new accounts (`EUR,USD` by default). Existing ones are not changed. |
| `DEFAULT_TIMEZONE` | Initial instance timezone, such as `Europe/Rome` (`UTC` by default). Applied at first start only; afterwards change it in the admin settings. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Optional email delivery settings. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Optional push settings; both keys must be set together. |
| `GROUP_INVITE_SIGNUP`, `LOG_LEVEL` | Allow signup through group invites (`true` by default); logging level (`info` by default). |
