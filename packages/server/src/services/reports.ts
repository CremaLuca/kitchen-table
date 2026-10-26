import {
  buildCalendar,
  calendarRange,
  categoryStatistics,
  computeBalances,
  endOfLocalDay,
  FEES_KEY,
  localDateOf,
  netWorth,
  startOfLocalDay,
  type Calendar,
  type LocalDate,
  type Statistics,
  type TransactionRecord,
  type Weekday,
} from '@kitchen-table/domain';
import { and, eq, gte, inArray, lt, or } from 'drizzle-orm';
import { ownerPredicate, type Actor } from '../authz';
import type { ServiceContext } from '../context';
import { categories, transactions } from '../db/schema';
import { listAccounts, type AccountRow } from './accounts';
import { ensureMaterialized, maxDate } from './recurrence';
import { getUserSettings } from './settings';
import { toRecord } from './transactions';

export interface AccountScope {
  /** Every account the actor can read. */
  all: AccountRow[];
  /** Readable accounts that count in calendar, budgets and statistics. */
  active: AccountRow[];
}

export async function accountScope(ctx: ServiceContext, actor: Actor): Promise<AccountScope> {
  const all = await listAccounts(ctx, actor);
  return { all, active: all.filter((a) => !a.hidden) };
}

/** Transactions booked on the given accounts within an optional instant window. */
export async function loadFlowRecords(
  ctx: ServiceContext,
  accountIds: string[],
  window?: { from: Date; to: Date },
): Promise<TransactionRecord[]> {
  if (accountIds.length === 0) return [];
  const rows = await ctx.db
    .select()
    .from(transactions)
    .where(
      and(
        inArray(transactions.accountId, accountIds),
        eq(transactions.skipped, false),
        window ? gte(transactions.occurredAt, window.from) : undefined,
        window ? lt(transactions.occurredAt, window.to) : undefined,
      ),
    );
  return rows.map(toRecord);
}

export interface Amount {
  currency: string;
  amount: bigint;
}

export const toAmountList = (rec: Record<string, bigint>): Amount[] =>
  Object.entries(rec)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amount]) => ({ currency, amount }));

export interface BalancesResult {
  asOf: LocalDate;
  accounts: {
    accountId: string;
    balances: { currency: string; current: bigint; projected: bigint }[];
  }[];
  netWorth: { currency: string; current: bigint; projected: bigint }[];
}

/** Current balance counts transactions up to now; projected up to the end of `asOf` (user timezone). */
export async function getBalances(
  ctx: ServiceContext,
  actor: Actor,
  asOf?: LocalDate,
): Promise<BalancesResult> {
  const { timezone } = await getUserSettings(ctx.db, actor.userId);
  const now = ctx.now();
  const date = asOf ?? localDateOf(now, timezone);
  const projectedUpTo = new Date(endOfLocalDay(date, timezone).getTime() - 1);
  const { all } = await accountScope(ctx, actor);
  const ids = all.map((a) => a.id);
  await ensureMaterialized(ctx, ids, timezone, maxDate(localDateOf(now, timezone), date));

  const rows =
    ids.length === 0
      ? []
      : await ctx.db
          .select()
          .from(transactions)
          .where(
            and(
              or(
                inArray(transactions.accountId, ids),
                inArray(transactions.destinationAccountId, ids),
              ),
              eq(transactions.skipped, false),
            ),
          );
  const records = rows.map(toRecord);
  const current = computeBalances(records, now);
  const projected = computeBalances(records, projectedUpTo);
  const idSet = new Set(ids);

  const merge = (a?: Map<string, bigint>, b?: Map<string, bigint>, extra?: string) => {
    const currencies = new Set([
      ...(a?.keys() ?? []),
      ...(b?.keys() ?? []),
      ...(extra ? [extra] : []),
    ]);
    return [...currencies].sort().map((currency) => ({
      currency,
      current: a?.get(currency) ?? 0n,
      projected: b?.get(currency) ?? 0n,
    }));
  };

  const nwCurrent = netWorth(current, idSet);
  const nwProjected = netWorth(projected, idSet);
  return {
    asOf: date,
    accounts: all.map((a) => ({
      accountId: a.id,
      balances: merge(current.get(a.id), projected.get(a.id), a.defaultCurrency),
    })),
    netWorth: [...new Set([...Object.keys(nwCurrent), ...Object.keys(nwProjected)])]
      .sort()
      .map((currency) => ({
        currency,
        current: nwCurrent[currency] ?? 0n,
        projected: nwProjected[currency] ?? 0n,
      })),
  };
}

export interface CalendarResult extends Calendar {
  year: number;
  month: number;
  firstWeekday: Weekday;
  timezone: string;
}

export async function getCalendar(
  ctx: ServiceContext,
  actor: Actor,
  year: number,
  month: number,
): Promise<CalendarResult> {
  const settings = await getUserSettings(ctx.db, actor.userId);
  const firstWeekday = settings.firstWeekday as Weekday;
  const { from, to } = calendarRange(year, month, firstWeekday);
  const { active } = await accountScope(ctx, actor);
  await ensureMaterialized(
    ctx,
    active.map((a) => a.id),
    settings.timezone,
    to,
  );
  const txs = await loadFlowRecords(
    ctx,
    active.map((a) => a.id),
    { from: startOfLocalDay(from, settings.timezone), to: endOfLocalDay(to, settings.timezone) },
  );
  const cal = buildCalendar({
    txs,
    year,
    month,
    firstWeekday,
    timeZone: settings.timezone,
    now: ctx.now(),
  });
  return { ...cal, year, month, firstWeekday, timezone: settings.timezone };
}

export interface StatisticsResult {
  currency: string;
  from: LocalDate;
  to: LocalDate;
  stats: Statistics;
  /** Id of the owner's system Fees category, for labeling the fees group. */
  feesCategoryId: string | null;
}

export async function getStatistics(
  ctx: ServiceContext,
  actor: Actor,
  input: { currency: string; from?: LocalDate | undefined; to?: LocalDate | undefined },
): Promise<StatisticsResult> {
  const { timezone } = await getUserSettings(ctx.db, actor.userId);
  const today = localDateOf(ctx.now(), timezone);
  const to = input.to ?? today;
  const from = input.from ?? `${today.slice(0, 7)}-01`;
  const { active } = await accountScope(ctx, actor);
  await ensureMaterialized(
    ctx,
    active.map((a) => a.id),
    timezone,
    to,
  );
  const txs = await loadFlowRecords(
    ctx,
    active.map((a) => a.id),
    { from: startOfLocalDay(from, timezone), to: endOfLocalDay(to, timezone) },
  );
  const cats = await ctx.db.select().from(categories).where(ownerPredicate(categories, actor));
  const stats = categoryStatistics({
    txs,
    categories: cats.map((c) => ({ id: c.id, parentId: c.parentId, systemKey: c.systemKey })),
    currency: input.currency,
    from,
    to,
    timeZone: timezone,
  });
  const feesCategoryId = cats.find((c) => c.systemKey === 'fees')?.id ?? null;
  return { currency: input.currency, from, to, stats, feesCategoryId };
}

export { FEES_KEY };
