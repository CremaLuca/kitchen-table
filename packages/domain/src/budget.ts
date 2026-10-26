import { flowOf } from './balance';
import { DomainError } from './money';
import { daysInMonth, formatLocalDate, localDateOf, parseLocalDate, type LocalDate } from './time';
import type { CategoryNode, TransactionRecord } from './types';

export type Periodicity = 'monthly' | 'yearly';

/** Inclusive bounds of the budget period containing `date`; periods start on the 1st. */
export function budgetPeriod(
  periodicity: Periodicity,
  date: LocalDate,
): { start: LocalDate; end: LocalDate } {
  const { year, month } = parseLocalDate(date);
  if (periodicity === 'monthly') {
    return {
      start: formatLocalDate(year, month, 1),
      end: formatLocalDate(year, month, daysInMonth(year, month)),
    };
  }
  return { start: formatLocalDate(year, 1, 1), end: formatLocalDate(year, 12, 31) };
}

export type BarStatus = 'green' | 'orange' | 'red';

/** The bar is `budget * 4/3` long; the budget marker sits at 75%. */
export const BAR_MARKER = 0.75;

/** green below budget, orange up to budget x 1.3333 (the full bar), red above. */
export function barStatus(spent: bigint, budget: bigint): BarStatus {
  if (spent < budget) return 'green';
  if (spent * 3n <= budget * 4n) return 'orange';
  return 'red';
}

/** Filled share of the bar, 0..1. */
export function barFill(spent: bigint, budget: bigint): number {
  if (spent <= 0n) return 0;
  if (budget <= 0n) return 1;
  const permyriad = (spent * 30_000n) / (budget * 4n);
  return Math.min(1, Number(permyriad) / 10_000);
}

export interface BudgetItem {
  /** null = global (all categories) budget. */
  categoryId: string | null;
  currency: string;
  amount: bigint;
}

export interface BudgetIssue {
  code:
    | 'duplicate_item'
    | 'invalid_amount'
    | 'unknown_category'
    | 'parent_budget_missing'
    | 'children_exceed_parent';
  /** For `children_exceed_parent`: the parent category. */
  categoryId: string | null;
  currency: string;
}

/** A sub-category budget needs a parent budget in the same currency; its siblings' sum must fit it. */
export function validateBudgetItems(
  items: readonly BudgetItem[],
  categories: Iterable<CategoryNode>,
): BudgetIssue[] {
  const nodes = new Map<string, CategoryNode>();
  for (const c of categories) nodes.set(c.id, c);
  const issues: BudgetIssue[] = [];
  const seen = new Map<string, bigint>();
  const key = (categoryId: string | null, currency: string) => `${categoryId ?? ''}|${currency}`;

  for (const it of items) {
    const k = key(it.categoryId, it.currency);
    if (seen.has(k))
      issues.push({ code: 'duplicate_item', categoryId: it.categoryId, currency: it.currency });
    seen.set(k, it.amount);
  }
  const childSums = new Map<string, bigint>();
  for (const it of items) {
    const issue = (code: BudgetIssue['code']) =>
      issues.push({ code, categoryId: it.categoryId, currency: it.currency });
    if (it.amount <= 0n) issue('invalid_amount');
    if (it.categoryId === null) continue;
    const node = nodes.get(it.categoryId);
    if (!node) {
      issue('unknown_category');
      continue;
    }
    if (node.parentId) {
      const parent = seen.get(key(node.parentId, it.currency));
      if (parent === undefined) issue('parent_budget_missing');
      else {
        const k = key(node.parentId, it.currency);
        childSums.set(k, (childSums.get(k) ?? 0n) + it.amount);
      }
    }
  }
  for (const [k, sum] of childSums) {
    const parent = seen.get(k);
    if (parent !== undefined && sum > parent) {
      const [categoryId = '', currency = ''] = k.split('|');
      issues.push({ code: 'children_exceed_parent', categoryId, currency });
    }
  }
  return issues;
}

export interface BudgetRow {
  categoryId: string | null;
  parentId: string | null;
  currency: string;
  budget: bigint;
  spent: bigint;
  remaining: bigint;
  status: BarStatus;
  fill: number;
}

/**
 * Spending per budget item for the period containing `today`.
 * Days after today are excluded; all of today counts regardless of time.
 * `accountIds` restricts to included accounts (hidden accounts must be left out by the caller).
 */
export function budgetRows(input: {
  items: readonly BudgetItem[];
  categories: Iterable<CategoryNode>;
  txs: Iterable<TransactionRecord>;
  periodicity: Periodicity;
  today: LocalDate;
  timeZone: string;
  accountIds?: ReadonlySet<string> | null;
}): BudgetRow[] {
  const nodes = new Map<string, CategoryNode>();
  for (const c of input.categories) nodes.set(c.id, c);
  const { start, end } = budgetPeriod(input.periodicity, input.today);
  const last = end < input.today ? end : input.today;

  // spent keyed by `${categoryId|''}|${currency}`, counting a sub-category in its parent too
  const spent = new Map<string, bigint>();
  const bump = (categoryId: string | null, currency: string, amount: bigint) => {
    const k = `${categoryId ?? ''}|${currency}`;
    spent.set(k, (spent.get(k) ?? 0n) + amount);
  };

  for (const tx of input.txs) {
    if (input.accountIds && !input.accountIds.has(tx.accountId)) continue;
    const { expense } = flowOf(tx);
    if (expense <= 0n) continue;
    const day = localDateOf(tx.occurredAt, input.timeZone);
    if (day < start || day > last) continue;
    bump(null, tx.currency, expense);
    const categoryId = tx.type === 'transfer' ? null : (tx.categoryId ?? null);
    if (categoryId) {
      bump(categoryId, tx.currency, expense);
      const parentId = nodes.get(categoryId)?.parentId;
      if (parentId) bump(parentId, tx.currency, expense);
    }
  }

  return input.items.map((it) => {
    const s = spent.get(`${it.categoryId ?? ''}|${it.currency}`) ?? 0n;
    return {
      categoryId: it.categoryId,
      parentId: it.categoryId ? (nodes.get(it.categoryId)?.parentId ?? null) : null,
      currency: it.currency,
      budget: it.amount,
      spent: s,
      remaining: it.amount - s,
      status: barStatus(s, it.amount),
      fill: barFill(s, it.amount),
    };
  });
}

export function assertValidBudget(issues: BudgetIssue[]): void {
  if (issues.length > 0) {
    throw new DomainError('invalid_budget', issues.map((i) => i.code).join(', '));
  }
}
