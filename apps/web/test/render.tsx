import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { keys } from '../lib/queries';
import type { Account, Category, Currency, Owner, Settings } from '../lib/types';
import messages from '../messages/en.json';

export const settings: Settings = {
  language: 'en',
  timezone: 'Europe/Rome',
  firstWeekday: 1,
  earningColor: '#16a34a',
  expenseColor: '#dc2626',
  defaultView: 'calendar',
  notifySharedTransaction: true,
  notifyGroupInvite: true,
  notifyBudgetExceeded: true,
  notifyRecurringReminder: true,
  notifyImportSummary: true,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const full = { write: true, manage: true };

const currency = (code: string, name: string, precision: number): Currency => ({
  ownerType: 'user',
  ownerId: 'u1',
  code,
  name,
  precision,
  isCustom: false,
  capabilities: full,
  updatedAt: settings.updatedAt,
});

export const currencies: Currency[] = [
  currency('EUR', 'Euro', 2),
  currency('USD', 'US dollar', 2),
  currency('JPY', 'Yen', 0),
];

export const owners: Owner[] = [
  {
    ownerType: 'user',
    ownerId: 'u1',
    name: 'Me',
    relation: 'self',
    role: null,
    capabilities: full,
  },
];

export const account = (id: string, name: string, defaultCurrency = 'EUR'): Account => ({
  id,
  ownerType: 'user',
  ownerId: 'u1',
  name,
  type: 'checking',
  description: null,
  defaultCurrency,
  hidden: false,
  capabilities: full,
  createdAt: settings.updatedAt,
  updatedAt: settings.updatedAt,
});

export const accounts: Account[] = [
  account('00000000-0000-4000-8000-000000000001', 'Main'),
  account('00000000-0000-4000-8000-000000000002', 'Wallet'),
];

export const categories: Category[] = [];

/** Renders with the app providers and reference data already cached, so no network is needed. */
export function renderApp(ui: ReactElement, seed?: (client: QueryClient) => void) {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  client.setQueryData(keys.settings, settings);
  client.setQueryData(keys.currencies, currencies);
  client.setQueryData(keys.accounts, accounts);
  client.setQueryData(keys.categories, categories);
  client.setQueryData(keys.owners, owners);
  seed?.(client);
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    </NextIntlClientProvider>,
  );
}
