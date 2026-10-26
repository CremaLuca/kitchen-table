'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, unwrap } from './api';

/** Query keys. Account-data keys live under "data" so one call refetches them all after a write. */
export const keys = {
  me: ['me'] as const,
  settings: ['settings'] as const,
  data: ['data'] as const,
  currencies: ['data', 'currencies'] as const,
  accounts: ['data', 'accounts'] as const,
  categories: ['data', 'categories'] as const,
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

/** Call after any write to account data (transactions, accounts, budgets, categories). */
export function useInvalidateData() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: keys.data });
}
