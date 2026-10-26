import { flowOf } from './balance';
import { localDateOf, type LocalDate } from './time';
import type { CategoryNode, TransactionRecord } from './types';

/** Group key used for transfer fees. */
export const FEES_KEY = 'fees';

export interface CategoryTotal {
  /** Category id, `FEES_KEY`, or null for uncategorized. */
  key: string | null;
  total: bigint;
  children: { key: string; total: bigint }[];
}

export interface Statistics {
  earnings: CategoryTotal[];
  expenses: CategoryTotal[];
}

/** Sums by top-level category (sub-categories folded in) for one currency and date range. */
export function categoryStatistics(input: {
  txs: Iterable<TransactionRecord>;
  categories: Iterable<CategoryNode>;
  currency: string;
  from: LocalDate;
  to: LocalDate;
  timeZone: string;
}): Statistics {
  const nodes = new Map<string, CategoryNode>();
  for (const c of input.categories) nodes.set(c.id, c);

  type Acc = { total: bigint; children: Map<string, bigint> };
  const earnings = new Map<string | null, Acc>();
  const expenses = new Map<string | null, Acc>();

  const bump = (target: Map<string | null, Acc>, categoryId: string | null, amount: bigint) => {
    const node = categoryId ? nodes.get(categoryId) : undefined;
    const top = node?.parentId ? node.parentId : categoryId;
    let acc = target.get(top);
    if (!acc) target.set(top, (acc = { total: 0n, children: new Map() }));
    acc.total += amount;
    if (node?.parentId) acc.children.set(node.id, (acc.children.get(node.id) ?? 0n) + amount);
  };

  for (const tx of input.txs) {
    const day = localDateOf(tx.occurredAt, input.timeZone);
    if (day < input.from || day > input.to) continue;
    if (tx.currency !== input.currency) continue;
    const { earning, expense } = flowOf(tx);
    if (earning > 0n) bump(earnings, tx.categoryId ?? null, earning);
    if (expense > 0n)
      bump(expenses, tx.type === 'transfer' ? FEES_KEY : (tx.categoryId ?? null), expense);
  }

  const finish = (m: Map<string | null, Acc>): CategoryTotal[] =>
    [...m.entries()]
      .map(([key, acc]) => ({
        key,
        total: acc.total,
        children: [...acc.children.entries()]
          .map(([k, total]) => ({ key: k, total }))
          .sort((a, b) => (a.total < b.total ? 1 : a.total > b.total ? -1 : 0)),
      }))
      .sort((a, b) => (a.total < b.total ? 1 : a.total > b.total ? -1 : 0));

  return { earnings: finish(earnings), expenses: finish(expenses) };
}
