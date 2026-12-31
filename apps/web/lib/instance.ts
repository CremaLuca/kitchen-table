// Operator settings read by server components; the API validates the same variables at startup.

export const appName = (): string => process.env.APP_NAME?.trim() || 'Kitchen table';

/** The first of DEFAULT_CURRENCIES, preselected when creating an account. */
export const preferredCurrency = (): string =>
  process.env.DEFAULT_CURRENCIES?.split(',')
    .map((c) => c.trim().toUpperCase())
    .find(Boolean) ?? 'EUR';
