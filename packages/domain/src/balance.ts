import type { TransactionRecord } from './types';
import { localDateOf, type LocalDate } from './time';

export interface BalanceEffect {
  accountId: string;
  currency: string;
  delta: bigint;
}

/** Single definition of how each transaction type moves money. */
export function balanceEffects(tx: TransactionRecord): BalanceEffect[] {
  switch (tx.type) {
    case 'expense':
      return [{ accountId: tx.accountId, currency: tx.currency, delta: -tx.amount }];
    case 'earning':
      return [{ accountId: tx.accountId, currency: tx.currency, delta: tx.amount }];
    case 'adjustment':
      return [{ accountId: tx.accountId, currency: tx.currency, delta: tx.amount }];
    case 'transfer': {
      const fee = tx.fee ?? 0n;
      const effects: BalanceEffect[] = [
        { accountId: tx.accountId, currency: tx.currency, delta: -(tx.amount + fee) },
      ];
      if (tx.destinationAccountId) {
        effects.push({
          accountId: tx.destinationAccountId,
          currency: tx.currency,
          delta: tx.amount,
        });
      }
      return effects;
    }
    case 'conversion': {
      const effects: BalanceEffect[] = [
        { accountId: tx.accountId, currency: tx.currency, delta: -tx.amount },
      ];
      if (tx.destinationCurrency && tx.destinationAmount != null) {
        effects.push({
          accountId: tx.accountId,
          currency: tx.destinationCurrency,
          delta: tx.destinationAmount,
        });
      }
      return effects;
    }
  }
}

/** accountId -> currency -> minor units */
export type Balances = Map<string, Map<string, bigint>>;

/** Balances including every transaction with occurredAt <= upTo. */
export function computeBalances(txs: Iterable<TransactionRecord>, upTo: Date): Balances {
  const out: Balances = new Map();
  for (const tx of txs) {
    if (tx.occurredAt.getTime() > upTo.getTime()) continue;
    for (const e of balanceEffects(tx)) {
      let perCurrency = out.get(e.accountId);
      if (!perCurrency) out.set(e.accountId, (perCurrency = new Map()));
      perCurrency.set(e.currency, (perCurrency.get(e.currency) ?? 0n) + e.delta);
    }
  }
  return out;
}

/** One total per currency across the given accounts (all accounts when omitted). */
export function netWorth(
  balances: Balances,
  accountIds?: ReadonlySet<string>,
): Record<string, bigint> {
  const out: Record<string, bigint> = {};
  for (const [accountId, perCurrency] of balances) {
    if (accountIds && !accountIds.has(accountId)) continue;
    for (const [currency, amount] of perCurrency) out[currency] = (out[currency] ?? 0n) + amount;
  }
  return out;
}

export type CurrencyAmounts = Record<string, bigint>;

export interface DayTotals {
  earnings: CurrencyAmounts;
  expenses: CurrencyAmounts;
}

function add(target: CurrencyAmounts, currency: string, amount: bigint): void {
  target[currency] = (target[currency] ?? 0n) + amount;
}

/**
 * Earnings and expenses of one transaction as shown in sums, statistics and budgets.
 * Transfers contribute only their fee; conversions and adjustments contribute nothing.
 */
export function flowOf(tx: TransactionRecord): { earning: bigint; expense: bigint } {
  switch (tx.type) {
    case 'earning':
      return { earning: tx.amount, expense: 0n };
    case 'expense':
      return { earning: 0n, expense: tx.amount };
    case 'transfer':
      return { earning: 0n, expense: tx.fee ?? 0n };
    default:
      return { earning: 0n, expense: 0n };
  }
}

/** Per-currency earning/expense sums per local day (days in the given timezone). */
export function dailyTotals(
  txs: Iterable<TransactionRecord>,
  timeZone: string,
): Map<LocalDate, DayTotals> {
  const out = new Map<LocalDate, DayTotals>();
  for (const tx of txs) {
    const { earning, expense } = flowOf(tx);
    if (earning === 0n && expense === 0n) continue;
    const day = localDateOf(tx.occurredAt, timeZone);
    let totals = out.get(day);
    if (!totals) out.set(day, (totals = { earnings: {}, expenses: {} }));
    if (earning !== 0n) add(totals.earnings, tx.currency, earning);
    if (expense !== 0n) add(totals.expenses, tx.currency, expense);
  }
  return out;
}

export function netOf(totals: DayTotals): CurrencyAmounts {
  const out: CurrencyAmounts = {};
  for (const [c, a] of Object.entries(totals.earnings)) add(out, c, a);
  for (const [c, a] of Object.entries(totals.expenses)) add(out, c, -a);
  return out;
}
