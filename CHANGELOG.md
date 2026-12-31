# Changelog

Changes that matter to people running an instance. See [Upgrading](README.md#upgrading).

## Unreleased

### Added

- Optional sign-in through one operator-configured OIDC provider, including automatic account provisioning and verified-email linking. Password sign-in remains available.
- `APP_NAME` sets the name shown in the browser, the installed app and emails.
- `DEFAULT_CURRENCIES` sets the currencies seeded for new users and groups. Existing ones are not changed.
- `DEFAULT_TIMEZONE` sets the instance timezone at first start. Existing instances keep theirs.
- Upgrade instructions and this changelog.

### Fixed

- The Budget page counted only the spending of the 1st of the month (of 1 January for yearly budgets). Stored data was not affected.
- Updated Next.js to 16.5.3 to address a framework security advisory.

### Upgrade notes

- A forward-only migration adds an optional session field for OIDC logout. No configuration change is required unless enabling OIDC; see [OIDC sign-in](README.md#oidc-sign-in) for setup and account-linking trust implications.
- The service worker refreshes its caches on upgrade; queued offline writes are retained.
- `docker-compose.yml` passes the new variables to the app. If you edited that file, follow the stash step in [Upgrading](README.md#upgrading).
