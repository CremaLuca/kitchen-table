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
  statisticsTransactionIds,
  type Calendar,
  type LocalDate,
  type Statistics,
  type StatisticsKind,
  type TransactionRecord,
  type Weekday,
} from '@kitchen-table/domain';
import { and, desc, eq, gte, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import type { Actor } from '../authz';
import type { ServiceContext } from '../context';
import { categories, transactions } from '../db/schema';
import { listAccounts, type AccountRow } from './accounts';
import { ensureMaterialized, maxDate } from './recurrence';
import { getUserSettings } from './settings';
import { hydrate, toRecord, type TransactionDto } from './transactions';
import { readableCategories } from './visibility';
import { currencyKeys, type CurrencyKeys } from './precision';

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
  /** Only set when visible owners disagree on the precision of this currency code. */
  precision?: number;
}

export const toAmountList = (rec: Record<string, bigint>, keys?: CurrencyKeys): Amount[] =>
  Object.entries(rec)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, amount]) => ({ ...(keys ? keys.split(key) : { currency: key }), amount }));

export interface BalanceRow {
  currency: string;
  precision?: number;
  current: bigint;
  projected: bigint;
}

export interface BalancesResult {
  asOf: LocalDate;
  accounts: { accountId: string; balances: BalanceRow[] }[];
  netWorth: BalanceRow[];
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
  const keys = await currencyKeys(ctx, all);
  await ensureMaterialized(ctx, ids, timezone, maxDate(localDateOf(now, timezone), date));

  // Aggregate in SQL: balance effects are linear in amount, fee and destination amount, so
  // transactions of the same shape can be summed per window before applying them.
  const sumUpTo = (column: SQL, upTo: Date) =>
    sql<string>`coalesce(sum(${column}) filter (where ${transactions.occurredAt} <= ${upTo.toISOString()}::timestamptz), 0)`;
  const groups =
    ids.length === 0
      ? []
      : await ctx.db
          .select({
            type: transactions.type,
            accountId: transactions.accountId,
            destinationAccountId: transactions.destinationAccountId,
            currency: transactions.currency,
            destinationCurrency: transactions.destinationCurrency,
            curAmount: sumUpTo(sql`${transactions.amount}`, now),
            curFee: sumUpTo(sql`${transactions.fee}`, now),
            curDest: sumUpTo(sql`${transactions.destinationAmount}`, now),
            projAmount: sumUpTo(sql`${transactions.amount}`, projectedUpTo),
            projFee: sumUpTo(sql`${transactions.fee}`, projectedUpTo),
            projDest: sumUpTo(sql`${transactions.destinationAmount}`, projectedUpTo),
          })
          .from(transactions)
          .where(
            and(
              or(
                inArray(transactions.accountId, ids),
                inArray(transactions.destinationAccountId, ids),
              ),
              eq(transactions.skipped, false),
            ),
          )
          .groupBy(
            transactions.type,
            transactions.accountId,
            transactions.destinationAccountId,
            transactions.currency,
            transactions.destinationCurrency,
          );
  const aggregate = (
    amount: 'curAmount' | 'projAmount',
    fee: 'curFee' | 'projFee',
    dest: 'curDest' | 'projDest',
  ) =>
    keys.remap(
      groups.map((g): TransactionRecord => ({
        id: 'aggregate',
        type: g.type,
        occurredAt: new Date(0),
        currency: g.currency,
        amount: BigInt(g[amount]),
        accountId: g.accountId,
        destinationAccountId: g.destinationAccountId,
        fee: g.type === 'transfer' ? BigInt(g[fee]) : null,
        destinationCurrency: g.destinationCurrency,
        destinationAmount: g.destinationCurrency ? BigInt(g[dest]) : null,
      })),
    );
  const epoch = new Date(0);
  const current = computeBalances(aggregate('curAmount', 'curFee', 'curDest'), epoch);
  const projected = computeBalances(aggregate('projAmount', 'projFee', 'projDest'), epoch);
  const idSet = new Set(ids);

  const merge = (
    a: Map<string, bigint> | undefined,
    b: Map<string, bigint> | undefined,
    extra: string,
  ): BalanceRow[] => {
    const currencies = new Set([...(a?.keys() ?? []), ...(b?.keys() ?? []), extra]);
    return [...currencies].sort().map((key) => ({
      ...keys.split(key),
      current: a?.get(key) ?? 0n,
      projected: b?.get(key) ?? 0n,
    }));
  };

  const nwCurrent = netWorth(current, idSet);
  const nwProjected = netWorth(projected, idSet);
  return {
    asOf: date,
    accounts: all.map((a) => ({
      accountId: a.id,
      balances: merge(current.get(a.id), projected.get(a.id), keys.key(a.id, a.defaultCurrency)),
    })),
    netWorth: [...new Set([...Object.keys(nwCurrent), ...Object.keys(nwProjected)])]
      .sort()
      .map((key) => ({
        ...keys.split(key),
        current: nwCurrent[key] ?? 0n,
        projected: nwProjected[key] ?? 0n,
      })),
  };
}

export interface CalendarResult extends Calendar {
  year: number;
  month: number;
  firstWeekday: Weekday;
  timezone: string;
  keys: CurrencyKeys;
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
  const keys = await currencyKeys(ctx, active);
  const txs = keys.remap(
    await loadFlowRecords(
      ctx,
      active.map((a) => a.id),
      { from: startOfLocalDay(from, settings.timezone), to: endOfLocalDay(to, settings.timezone) },
    ),
  );
  const cal = buildCalendar({
    txs,
    year,
    month,
    firstWeekday,
    timeZone: settings.timezone,
    now: ctx.now(),
  });
  return { ...cal, year, month, firstWeekday, timezone: settings.timezone, keys };
}

export interface StatisticsResult {
  currency: string;
  /** Only set when visible owners disagree on the precision of `currency`. */
  precision?: number;
  from: LocalDate;
  to: LocalDate;
  stats: Statistics;
  /** Id of the owner's system Fees category, for labeling the fees group. */
  feesCategoryId: string | null;
}

interface StatisticsRange {
  currency: string;
  precision?: number | undefined;
  from?: LocalDate | undefined;
  to?: LocalDate | undefined;
}

/** What `getStatistics` and `getStatisticsTransactions` both compute over, so lists match totals. */
async function loadStatisticsInput(ctx: ServiceContext, actor: Actor, input: StatisticsRange) {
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
  const keys = await currencyKeys(ctx, active);
  const txs = keys.remap(
    await loadFlowRecords(
      ctx,
      active.map((a) => a.id),
      { from: startOfLocalDay(from, timezone), to: endOfLocalDay(to, timezone) },
    ),
  );
  const cats = await ctx.db.select().from(categories).where(readableCategories(actor));
  const key = keys.keyOfCode(input.currency, input.precision);
  const calc = {
    txs,
    categories: cats.map((c) => ({
      id: c.id,
      parentId: c.parentId,
      systemKey: c.systemKey,
      name: c.name,
      kind: c.kind,
    })),
    currency: key,
    from,
    to,
    timeZone: timezone,
  };
  const feesCategoryId = cats.find((c) => c.systemKey === 'fees')?.id ?? null;
  return { calc, keys, key, feesCategoryId };
}

export async function getStatistics(
  ctx: ServiceContext,
  actor: Actor,
  input: StatisticsRange,
): Promise<StatisticsResult> {
  const { calc, keys, key, feesCategoryId } = await loadStatisticsInput(ctx, actor, input);
  const stats = categoryStatistics(calc);
  return { ...keys.split(key), from: calc.from, to: calc.to, stats, feesCategoryId };
}

/**
 * The transactions behind one statistics row, newest first. `categoryId` null = uncategorized;
 * a top-level id includes its sub-categories, a sub-category id only itself.
 */
export async function getStatisticsTransactions(
  ctx: ServiceContext,
  actor: Actor,
  input: StatisticsRange & { kind: StatisticsKind; categoryId?: string | undefined },
): Promise<TransactionDto[]> {
  const { calc, feesCategoryId } = await loadStatisticsInput(ctx, actor, input);
  const node = calc.categories.find((c) => c.id === input.categoryId);
  const isFees = input.kind === 'expense' && input.categoryId === feesCategoryId && !!feesCategoryId;
  const ids = statisticsTransactionIds({
    ...calc,
    kind: input.kind,
    categoryKey: isFees ? FEES_KEY : (node?.parentId ?? input.categoryId ?? null),
    ...(node?.parentId ? { childId: node.id } : {}),
  });
  if (ids.length === 0) return [];
  const rows = await ctx.db
    .select()
    .from(transactions)
    .where(inArray(transactions.id, ids))
    .orderBy(desc(transactions.occurredAt), desc(transactions.id));
  return hydrate(ctx.db, rows);
}

export { FEES_KEY };
