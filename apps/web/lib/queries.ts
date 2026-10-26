'use client';

import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, unwrap } from './api';

/** Query keys. Account-data keys live under "data" so one call refetches them all after a write. */
export const keys = {
  me: ['me'] as const,
  settings: ['settings'] as const,
  data: ['data'] as const,
  currencies: ['data', 'currencies'] as const,
  accounts: ['data', 'accounts'] as const,
  categories: ['data', 'categories'] as const,
  calendar: (month: string) => ['data', 'calendar', month] as const,
  transactions: (from: string, to: string) => ['data', 'transactions', from, to] as const,
  budget: ['data', 'budget'] as const,
  budgetStatus: (date: string) => ['data', 'budgetStatus', date] as const,
  statistics: (currency: string, from: string, to: string) =>
    ['data', 'statistics', currency, from, to] as const,
  balances: (asOf: string) => ['data', 'balances', asOf] as const,
  search: (q: string) => ['data', 'search', q] as const,
  apiKeys: ['apiKeys'] as const,
  adminUsers: ['admin', 'users'] as const,
  adminInvites: ['admin', 'invites'] as const,
  adminDefaults: ['admin', 'defaults'] as const,
};

export const useMe = () =>
  useQuery({ queryKey: keys.me, queryFn: () => unwrap(api.GET('/api/v1/me')), staleTime: 300_000 });

export const useSettings = (enabled = true) =>
  useQuery({
    queryKey: keys.settings,
    queryFn: () => unwrap(api.GET('/api/v1/settings')),
    staleTime: 300_000,
    enabled,
  });

export const useCurrencies = () =>
  useQuery({
    queryKey: keys.currencies,
    queryFn: () => unwrap(api.GET('/api/v1/currencies')),
    staleTime: 300_000,
  });

export const useAccounts = () =>
  useQuery({ queryKey: keys.accounts, queryFn: () => unwrap(api.GET('/api/v1/accounts')) });

export const useCategories = () =>
  useQuery({ queryKey: keys.categories, queryFn: () => unwrap(api.GET('/api/v1/categories')) });

export const useCalendar = (month: string) =>
  useQuery({
    queryKey: keys.calendar(month),
    queryFn: () => unwrap(api.GET('/api/v1/calendar', { params: { query: { month } } })),
    placeholderData: (previous) => previous,
  });

export const useTransactions = (from: string, to: string, enabled = true) =>
  useQuery({
    queryKey: keys.transactions(from, to),
    enabled,
    queryFn: async () => {
      const items = [];
      let cursor: string | undefined;
      do {
        const page = await unwrap(
          api.GET('/api/v1/transactions', {
            params: { query: { from, to, limit: 200, ...(cursor ? { cursor } : {}) } },
          }),
        );
        items.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return items;
    },
  });

/** The budget, or null when none was created yet. */
export const useBudget = () =>
  useQuery({
    queryKey: keys.budget,
    queryFn: async () => {
      try {
        return await unwrap(api.GET('/api/v1/budget'));
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }
    },
  });

export const useBudgetStatus = (date: string, enabled: boolean) =>
  useQuery({
    queryKey: keys.budgetStatus(date),
    enabled,
    queryFn: () => unwrap(api.GET('/api/v1/budget/status', { params: { query: { date } } })),
  });

export const useStatistics = (currency: string, from: string, to: string, enabled = true) =>
  useQuery({
    queryKey: keys.statistics(currency, from, to),
    enabled: enabled && currency !== '',
    queryFn: () =>
      unwrap(api.GET('/api/v1/statistics', { params: { query: { currency, from, to } } })),
  });

export const useBalances = (asOf: string) =>
  useQuery({
    queryKey: keys.balances(asOf),
    queryFn: () => unwrap(api.GET('/api/v1/balances', { params: { query: { asOf } } })),
    placeholderData: (previous) => previous,
  });

export const useSearch = (q: string) =>
  useInfiniteQuery({
    queryKey: keys.search(q),
    enabled: q.trim() !== '',
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET('/api/v1/search', {
          params: { query: { q, limit: 50, ...(pageParam ? { cursor: pageParam } : {}) } },
        }),
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

export const useSuggestions = (kind: 'name' | 'tag' | 'accountType', q: string) =>
  useQuery({
    queryKey: ['data', 'suggestions', kind, q],
    queryFn: () => unwrap(api.GET('/api/v1/suggestions', { params: { query: { kind, q } } })),
    staleTime: 60_000,
  });

/** Call after any write to account data (transactions, accounts, budgets, categories). */
export function useInvalidateData() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: keys.data });
}
