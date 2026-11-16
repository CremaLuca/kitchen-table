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

/** Case- and whitespace-insensitive form used to match category names. */
export const normalizeCategoryName = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Maps every category id to the id that stands for its same-named group. Top-level categories
 * merge by kind and name, sub-categories by merged parent and name; system and unnamed ones stay alone.
 * The first id in sorted order wins so the choice is stable across requests.
 */
function canonicalIds(categories: Iterable<CategoryNode>): Map<string, string> {
  const nodes = [...categories].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const canon = new Map<string, string>();
  const firstByKey = new Map<string, string>();
  const pick = (n: CategoryNode, parent: string) => {
    if (n.systemKey || n.name === undefined) return n.id;
    const key = `${n.kind ?? ''}\0${parent}\0${normalizeCategoryName(n.name)}`;
    const first = firstByKey.get(key);
    if (first !== undefined) return first;
    firstByKey.set(key, n.id);
    return n.id;
  };
  for (const n of nodes) if (!n.parentId) canon.set(n.id, pick(n, ''));
  for (const n of nodes) if (n.parentId) canon.set(n.id, pick(n, canon.get(n.parentId) ?? n.parentId));
  return canon;
}

/** Each in-scope transaction with the statistics group it counts toward (one or two entries). */
function* classify(input: StatisticsInput): Generator<Classified> {
  const nodes = new Map<string, CategoryNode>();
  for (const c of input.categories) nodes.set(c.id, c);
  const canon = canonicalIds(nodes.values());
  const canonical = (id: string) => canon.get(id) ?? id;

  const place = (categoryId: string | null) => {
    const node = categoryId ? nodes.get(categoryId) : undefined;
    return node?.parentId
      ? { top: canonical(node.parentId), child: canonical(node.id) }
      : { top: categoryId === null ? null : canonical(categoryId), child: null };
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
  const canon = canonicalIds(input.categories);
  const categoryKey = input.categoryKey === null ? null : (canon.get(input.categoryKey) ?? input.categoryKey);
  const childId = input.childId === undefined ? undefined : (canon.get(input.childId) ?? input.childId);
  for (const c of classify(input)) {
    if (c.kind !== input.kind || c.top !== categoryKey) continue;
    if (childId !== undefined && c.child !== childId) continue;
    ids.add(c.tx.id);
  }
  return [...ids];
}
