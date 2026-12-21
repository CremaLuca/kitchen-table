'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { ApiError, api, unwrap } from './api';
import { useOwnerFilter } from './owner-filter-context';
import type { Category, OwnerRef } from './types';

/** Query keys. Account-data keys live under "data" so one call refetches them all after a write. */
export const keys = {
  me: ['me'] as const,
  settings: ['settings'] as const,
  data: ['data'] as const,
  currencies: ['data', 'currencies'] as const,
  accounts: ['data', 'accounts'] as const,
  categories: ['data', 'categories'] as const,
  owners: ['data', 'owners'] as const,
  groups: ['data', 'groups'] as const,
  group: (id: string) => ['data', 'groups', id] as const,
  groupMembers: (id: string) => ['data', 'groups', id, 'members'] as const,
  groupInvites: (id: string) => ['data', 'groups', id, 'invites'] as const,
  calendar: (month: string, owners?: string) => ['data', 'calendar', month, owners] as const,
  transactions: (from: string, to: string, owners?: string, accountId?: string) =>
    ['data', 'transactions', from, to, owners, accountId] as const,
  budget: (owner?: OwnerRef) => ['data', 'budget', owner?.ownerType, owner?.ownerId] as const,
  budgetStatus: (date: string, owner?: OwnerRef) =>
    ['data', 'budgetStatus', date, owner?.ownerType, owner?.ownerId] as const,
  statistics: (currency: string, from: string, to: string, owners?: string) =>
    ['data', 'statistics', currency, from, to, owners] as const,
  balances: (asOf: string, owners?: string) => ['data', 'balances', asOf, owners] as const,
  statisticsTransactions: (
    currency: string,
    from: string,
    to: string,
    kind: string,
    categoryId: string | null,
    owners?: string,
  ) => ['data', 'statisticsTransactions', currency, from, to, kind, categoryId, owners] as const,
  search: (q: string, owners?: string) => ['data', 'search', q, owners] as const,
  shares: ['data', 'shares'] as const,
  notifications: ['notifications'] as const,
  pushConfig: ['pushConfig'] as const,
  apiKeys: ['apiKeys'] as const,
  adminUsers: ['admin', 'users'] as const,
  adminInvites: ['admin', 'invites'] as const,
  adminDefaults: ['admin', 'defaults'] as const,
};

/** Query parameters naming an owner; none means yourself. Extra fields of richer owner objects are dropped. */
const ownerQuery = (owner?: OwnerRef) =>
  owner ? { ownerType: owner.ownerType, ownerId: owner.ownerId } : {};

/** The `owners` parameter of the current owner filter; nothing when it does not narrow. */
const ownersQuery = (param: string | undefined) => (param === undefined ? {} : { owners: param });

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

/** Transaction count behind an account delete; fetched only while `enabled`. */
export const useAccountUsage = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: ['data', 'accountUsage', id] as const,
    queryFn: () => unwrap(api.GET('/api/v1/accounts/{id}/usage', { params: { path: { id } } })),
    enabled,
    gcTime: 0,
  });

/** What blocks a category delete; fetched only while `enabled`. */
export const useCategoryUsage = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: ['data', 'categoryUsage', id] as const,
    queryFn: () => unwrap(api.GET('/api/v1/categories/{id}/usage', { params: { path: { id } } })),
    enabled,
    gcTime: 0,
  });

export interface ReorderCategories {
  kind: Category['kind'];
  parentId: string | null;
  ids: string[];
  owner?: OwnerRef | undefined;
}

/** Saves a sibling order; the cache follows at once and rolls back when the server refuses. */
export function useReorderCategories() {
  const client = useQueryClient();
  const invalidate = useInvalidateData();
  return useMutation({
    mutationFn: (v: ReorderCategories) =>
      unwrap(
        api.POST('/api/v1/categories/reorder', {
          body: { ...ownerQuery(v.owner), kind: v.kind, parentId: v.parentId, ids: v.ids },
        }),
      ),
    onMutate: async (v) => {
      await client.cancelQueries({ queryKey: keys.categories });
      const previous = client.getQueryData<Category[]>(keys.categories);
      client.setQueryData<Category[]>(keys.categories, (list) => {
        if (!list) return list;
        const position = new Map(v.ids.map((id, i) => [id, i]));
        const next = list.map((c) =>
          position.has(c.id) ? { ...c, sortOrder: position.get(c.id)! } : c,
        );
        return next.sort(
          (a, b) =>
            a.kind.localeCompare(b.kind) ||
            Number(a.system) - Number(b.system) ||
            a.sortOrder - b.sortOrder,
        );
      });
      return { previous };
    },
    onError: (_error, _v, context) => {
      if (context?.previous) client.setQueryData(keys.categories, context.previous);
    },
    onSettled: invalidate,
  });
}

export const useCalendar = (month: string) => {
  const { param, ready } = useOwnerFilter();
  return useQuery({
    queryKey: keys.calendar(month, param),
    enabled: ready,
    queryFn: () =>
      unwrap(api.GET('/api/v1/calendar', { params: { query: { month, ...ownersQuery(param) } } })),
    placeholderData: (previous) => previous,
  });
};

export const useTransactions = (from: string, to: string, enabled = true, accountId?: string) => {
  const { param, ready } = useOwnerFilter();
  return useQuery({
    queryKey: keys.transactions(from, to, param, accountId),
    enabled: enabled && ready,
    queryFn: async () => {
      const items = [];
      let cursor: string | undefined;
      do {
        const page = await unwrap(
          api.GET('/api/v1/transactions', {
            params: {
              query: {
                from,
                to,
                limit: 200,
                ...ownersQuery(param),
                ...(accountId ? { accountId } : {}),
                ...(cursor ? { cursor } : {}),
              },
            },
          }),
        );
        items.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return items;
    },
  });
};

/** The budget of an owner (default: yourself), or null when none was created yet. */
export const useBudget = (owner?: OwnerRef) =>
  useQuery({
    queryKey: keys.budget(owner),
    queryFn: async () => {
      try {
        return await unwrap(api.GET('/api/v1/budget', { params: { query: ownerQuery(owner) } }));
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }
    },
  });

export const useBudgetStatus = (date: string, enabled: boolean, owner?: OwnerRef) =>
  useQuery({
    queryKey: keys.budgetStatus(date, owner),
    enabled,
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/budget/status', { params: { query: { date, ...ownerQuery(owner) } } }),
      ),
  });

/** Yourself, your groups and users who shared with you, with what you may do with each. */
export const useOwners = () =>
  useQuery({
    queryKey: keys.owners,
    queryFn: () => unwrap(api.GET('/api/v1/owners')),
    staleTime: 300_000,
  });

export const useGroups = () =>
  useQuery({ queryKey: keys.groups, queryFn: () => unwrap(api.GET('/api/v1/groups')) });

export const useGroup = (id: string) =>
  useQuery({
    queryKey: keys.group(id),
    queryFn: () => unwrap(api.GET('/api/v1/groups/{id}', { params: { path: { id } } })),
    retry: false,
  });

export const useGroupMembers = (id: string) =>
  useQuery({
    queryKey: keys.groupMembers(id),
    queryFn: () => unwrap(api.GET('/api/v1/groups/{id}/members', { params: { path: { id } } })),
  });

export const useGroupInvites = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: keys.groupInvites(id),
    enabled,
    queryFn: () => unwrap(api.GET('/api/v1/groups/{id}/invites', { params: { path: { id } } })),
  });

export const useStatistics = (currency: string, from: string, to: string, enabled = true) => {
  const { param, ready } = useOwnerFilter();
  return useQuery({
    queryKey: keys.statistics(currency, from, to, param),
    enabled: enabled && ready && currency !== '',
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/statistics', {
          params: { query: { currency, from, to, ...ownersQuery(param) } },
        }),
      ),
  });
};

export const useStatisticsTransactions = (
  input: {
    currency: string;
    from: string;
    to: string;
    kind: 'expense' | 'earning';
    categoryId: string | null;
  } | null,
) => {
  const { param, ready } = useOwnerFilter();
  return useQuery({
    queryKey: input
      ? keys.statisticsTransactions(
          input.currency,
          input.from,
          input.to,
          input.kind,
          input.categoryId,
          param,
        )
      : ['data', 'statisticsTransactions'],
    enabled: input !== null && ready,
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/statistics/transactions', {
          params: {
            query: {
              currency: input!.currency,
              from: input!.from,
              to: input!.to,
              kind: input!.kind,
              ...(input!.categoryId ? { categoryId: input!.categoryId } : {}),
              ...ownersQuery(param),
            },
          },
        }),
      ),
  });
};

export const useBalances = (asOf: string) => {
  const { param, ready } = useOwnerFilter();
  return useQuery({
    queryKey: keys.balances(asOf, param),
    enabled: ready,
    queryFn: () =>
      unwrap(api.GET('/api/v1/balances', { params: { query: { asOf, ...ownersQuery(param) } } })),
    placeholderData: (previous) => previous,
  });
};

export const useSearch = (q: string) => {
  const { param, ready } = useOwnerFilter();
  return useInfiniteQuery({
    queryKey: keys.search(q, param),
    enabled: ready && q.trim() !== '',
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET('/api/v1/search', {
          params: {
            query: {
              q,
              limit: 50,
              ...ownersQuery(param),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        }),
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
};

/** Your outgoing read-only shares. */
export const useShares = () =>
  useQuery({ queryKey: keys.shares, queryFn: () => unwrap(api.GET('/api/v1/shares')) });

/** Suggestions for `q`; the previous list stays until the next arrives, and survives errors. */
export function useSuggestions(kind: 'name' | 'tag', q: string, exclude: string[] = []): string[] {
  const joined = exclude.join(',');
  const { data } = useQuery({
    queryKey: ['data', 'suggestions', kind, q, joined],
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/suggestions', {
          params: { query: { kind, q, ...(joined ? { exclude: joined } : {}) } },
        }),
      ),
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  });
  const last = useRef<string[]>([]);
  if (data) last.current = data;
  return data ?? last.current;
}

/** Call after any write to account data (transactions, accounts, budgets, categories). */
export function useInvalidateData() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: keys.data });
}

/** Data derived from transactions; a transaction write leaves accounts, categories and budgets alone. */
const TRANSACTION_DERIVED = new Set([
  'calendar',
  'transactions',
  'budgetStatus',
  'statistics',
  'statisticsTransactions',
  'balances',
  'search',
  'suggestions',
]);

/** Call after creating, editing or deleting a transaction. */
export function useInvalidateTransactions() {
  const client = useQueryClient();
  return () =>
    client.invalidateQueries({
      predicate: (q) => q.queryKey[0] === 'data' && TRANSACTION_DERIVED.has(String(q.queryKey[1])),
    });
}
