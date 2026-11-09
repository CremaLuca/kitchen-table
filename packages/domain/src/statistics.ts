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

interface StatisticsInput {
  txs: Iterable<TransactionRecord>;
  categories: Iterable<CategoryNode>;
  currency: string;
  from: LocalDate;
  to: LocalDate;
  timeZone: string;
}

export type StatisticsKind = 'earning' | 'expense';

interface Classified {
  tx: TransactionRecord;
  kind: StatisticsKind;
  amount: bigint;
  /** Top-level category id, `FEES_KEY`, or null. */
  top: string | null;
  /** Sub-category id when the transaction sits in one. */
  child: string | null;
}

/** Each in-scope transaction with the statistics group it counts toward (one or two entries). */
function* classify(input: StatisticsInput): Generator<Classified> {
  const nodes = new Map<string, CategoryNode>();
  for (const c of input.categories) nodes.set(c.id, c);

  const place = (categoryId: string | null) => {
    const node = categoryId ? nodes.get(categoryId) : undefined;
    return node?.parentId
      ? { top: node.parentId, child: node.id }
      : { top: categoryId, child: null };
  };

  for (const tx of input.txs) {
    const day = localDateOf(tx.occurredAt, input.timeZone);
    if (day < input.from || day > input.to) continue;
    if (tx.currency !== input.currency) continue;
    const { earning, expense } = flowOf(tx);
    if (earning > 0n) yield { tx, kind: 'earning', amount: earning, ...place(tx.categoryId ?? null) };
    if (expense > 0n) {
      yield {
        tx,
        kind: 'expense',
        amount: expense,
        ...place(tx.type === 'transfer' ? FEES_KEY : (tx.categoryId ?? null)),
      };
    }
  }
}

/** Sums by top-level category (sub-categories folded in) for one currency and date range. */
export function categoryStatistics(input: StatisticsInput): Statistics {
  type Acc = { total: bigint; children: Map<string, bigint> };
  const earnings = new Map<string | null, Acc>();
  const expenses = new Map<string | null, Acc>();

  for (const { kind, amount, top, child } of classify(input)) {
    const target = kind === 'earning' ? earnings : expenses;
    let acc = target.get(top);
    if (!acc) target.set(top, (acc = { total: 0n, children: new Map() }));
    acc.total += amount;
    if (child) acc.children.set(child, (acc.children.get(child) ?? 0n) + amount);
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

/**
 * Ids of the transactions behind one statistics row, so a list matches the clicked total.
 * `categoryKey` is a top-level id, `FEES_KEY` or null (uncategorized); `childId` narrows to one sub-category.
 */
export function statisticsTransactionIds(
  input: StatisticsInput & { kind: StatisticsKind; categoryKey: string | null; childId?: string },
): string[] {
  const ids = new Set<string>();
  for (const c of classify(input)) {
    if (c.kind !== input.kind || c.top !== input.categoryKey) continue;
    if (input.childId !== undefined && c.child !== input.childId) continue;
    ids.add(c.tx.id);
  }
  return [...ids];
}
