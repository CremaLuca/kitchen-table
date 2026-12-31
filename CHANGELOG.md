# Changelog

Changes that matter to people running an instance. See [Upgrading](README.md#upgrading).

## Unreleased

### Added

- `APP_NAME` sets the name shown in the browser, the installed app and emails.
- `DEFAULT_CURRENCIES` sets the currencies seeded for new users and groups. Existing ones are not changed.
- `DEFAULT_TIMEZONE` sets the instance timezone at first start. Existing instances keep theirs.
- Upgrade instructions and this changelog.

### Fixed

- The Budget page counted only the spending of the 1st of the month (of 1 January for yearly budgets). Stored data was not affected.

### Upgrade notes

- No database migration and no required configuration change.
- `docker-compose.yml` passes the new variables to the app. If you edited that file, follow the stash step in [Upgrading](README.md#upgrading).
