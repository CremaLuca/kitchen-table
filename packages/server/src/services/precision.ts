import type { TransactionRecord } from '@kitchen-table/domain';
import { and, eq, or } from 'drizzle-orm';
import type { ServiceContext } from '../context';
import { currencies } from '../db/schema';
import type { AccountRow } from './accounts';

export interface CurrencyKeys {
  /** Aggregation key of a code as used on an account. */
  key(accountId: string, code: string): string;
  /** Key for a code requested by the client; `precision` picks one when owners disagree. */
  keyOfCode(code: string, precision?: number): string;
  /** Back to code; precision is set only when owners disagree on the code's precision. */
  split(key: string): { currency: string; precision?: number };
  remap(records: TransactionRecord[]): TransactionRecord[];
}

/**
 * Totals over several owners must not add amounts of the same code with different precision.
 * The key is the plain code unless the visible owners disagree, then `CODE@precision`.
 */
export async function currencyKeys(
  ctx: ServiceContext,
  accts: Pick<AccountRow, 'id' | 'ownerType' | 'ownerId'>[],
): Promise<CurrencyKeys> {
  const owners = new Map(accts.map((a) => [`${a.ownerType}:${a.ownerId}`, a]));
  const precisions = new Map<string, Map<string, number>>();
  if (owners.size > 0) {
    const rows = await ctx.db
      .select({
        ownerType: currencies.ownerType,
        ownerId: currencies.ownerId,
        code: currencies.code,
        precision: currencies.precision,
      })
      .from(currencies)
      .where(
        or(
          ...[...owners.values()].map((o) =>
            and(eq(currencies.ownerType, o.ownerType), eq(currencies.ownerId, o.ownerId)),
          ),
        ),
      );
    for (const r of rows) {
      const k = `${r.ownerType}:${r.ownerId}`;
      if (!precisions.has(k)) precisions.set(k, new Map());
      precisions.get(k)!.set(r.code, r.precision);
    }
  }
  const byAccount = new Map(accts.map((a) => [a.id, precisions.get(`${a.ownerType}:${a.ownerId}`)]));

  const seen = new Map<string, Set<number>>();
  for (const m of precisions.values()) {
    for (const [code, p] of m) {
      if (!seen.has(code)) seen.set(code, new Set());
      seen.get(code)!.add(p);
    }
  }
  const ambiguous = new Set([...seen].filter(([, s]) => s.size > 1).map(([code]) => code));

  const key = (accountId: string, code: string) => {
    if (!ambiguous.has(code)) return code;
    const p = byAccount.get(accountId)?.get(code);
    return p === undefined ? code : `${code}@${p}`;
  };

  return {
    key,
    keyOfCode: (code, precision) => {
      if (!ambiguous.has(code)) return code;
      return `${code}@${precision ?? Math.min(...seen.get(code)!)}`;
    },
    split: (k) => {
      const m = /^(.+)@(\d+)$/.exec(k);
      return m ? { currency: m[1]!, precision: Number(m[2]) } : { currency: k };
    },
    remap: (records) =>
      ambiguous.size === 0
        ? records
        : records.map((r) => ({
            ...r,
            currency: key(r.accountId, r.currency),
            destinationCurrency: r.destinationCurrency
              ? key(r.accountId, r.destinationCurrency)
              : r.destinationCurrency,
          })),
  };
}
