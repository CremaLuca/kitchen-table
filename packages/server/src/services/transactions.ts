import {
  computeBalances,
  convertAmount,
  rateFromAmounts,
  startOfLocalDay,
  endOfLocalDay,
  type Frequency,
  type LocalDate,
  type TransactionRecord,
  type TransactionType,
} from '@kitchen-table/domain';
import { and, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { can, type Actor } from '../authz';
import {
  DEFAULT_LIMIT,
  MAX_LIMIT,
  resolveWrite,
  sameValues,
  staleWriteError,
} from '../concurrency';
import type { ServiceContext } from '../context';
import type { Db } from '../db';
import { user } from '../db/auth-schema';
import {
  accounts,
  categories,
  repetitions,
  tags,
  transactionTags,
  transactions,
} from '../db/schema';
import { NotFoundError, ValidationError } from '../errors';
import { listAccounts, loadAccount, type AccountRow } from './accounts';
import { precisionsFor } from './currencies';
import { ensureMaterialized } from './recurrence';
import {
  createSeries,
  deleteFromSeries,
  editSeries,
  sameRule,
  type RepeatRule,
  type Scope,
  type TxValues,
} from './series';
import { getUserSettings } from './settings';
import { setTags } from './tags';

export type TransactionRow = typeof transactions.$inferSelect;

export interface RepeatInput {
  frequency: Frequency;
  interval?: number | undefined;
  endDate?: LocalDate | null | undefined;
}

export interface TransactionInput {
  type: TransactionType;
  occurredAt: Date;
  currency: string;
  /** Required except for adjustments given a `targetBalance`. */
  amount?: bigint | undefined;
  /** Adjustment only: the balance the account should have at `occurredAt`. */
  targetBalance?: bigint | undefined;
  name?: string | null | undefined;
  notes?: string | null | undefined;
  tags?: string[] | undefined;
  accountId: string;
  destinationAccountId?: string | undefined;
  fee?: bigint | undefined;
  destinationCurrency?: string | undefined;
  destinationAmount?: bigint | undefined;
  /** Conversion only; derived from the amounts when destinationAmount is given. */
  rate?: string | undefined;
  categoryId?: string | null | undefined;
  /** Starts a series, or (scope future/all) replaces the rule of the existing one. */
  repeat?: RepeatInput | undefined;
  updatedAt?: string | undefined;
}

export interface TransactionDto {
  row: TransactionRow;
  tags: string[];
  /** Conversion only: destination units per source unit. */
  rate: string | null;
  /** Rule of the series this transaction belongs to. */
  repeat: RepeatRule | null;
  /** Null for rows that predate creator tracking, or after the user is deleted. */
  creator: { id: string; username: string } | null;
}

export const toRecord = (r: TransactionRow): TransactionRecord => ({
  id: r.id,
  type: r.type,
  occurredAt: r.occurredAt,
  currency: r.currency,
  amount: r.amount,
  accountId: r.accountId,
  destinationAccountId: r.destinationAccountId,
  fee: r.fee,
  destinationCurrency: r.destinationCurrency,
  destinationAmount: r.destinationAmount,
  categoryId: r.categoryId,
});

export function encodeCursor(row: { occurredAt: Date; id: string }): string {
  return Buffer.from(`${row.occurredAt.toISOString()}|${row.id}`).toString('base64url');
}

export function decodeCursor(cursor: string): { occurredAt: Date; id: string } {
  const [iso, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  const at = new Date(iso ?? '');
  if (!iso || !id || Number.isNaN(at.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) {
    throw new ValidationError('invalid_cursor', 'Invalid cursor');
  }
  return { occurredAt: at, id };
}

export function cursorPredicate(cursor: string | undefined): SQL | undefined {
  if (!cursor) return undefined;
  const c = decodeCursor(cursor);
  return sql`(${transactions.occurredAt}, ${transactions.id}) < (${c.occurredAt.toISOString()}::timestamptz, ${c.id}::uuid)`;
}

/** Attaches tag names and conversion rates to rows. */
export async function hydrate(db: Db, rows: TransactionRow[]): Promise<TransactionDto[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const tagRows = await db
    .select({ transactionId: transactionTags.transactionId, name: tags.name })
    .from(transactionTags)
    .innerJoin(tags, eq(tags.id, transactionTags.tagId))
    .where(inArray(transactionTags.transactionId, ids))
    .orderBy(tags.name);
  const byTx = new Map<string, string[]>();
  for (const t of tagRows)
    byTx.set(t.transactionId, [...(byTx.get(t.transactionId) ?? []), t.name]);

  const conversions = rows.filter((r) => r.type === 'conversion');
  const rates = new Map<string, string>();
  if (conversions.length > 0) {
    const accs = await db
      .select()
      .from(accounts)
      .where(inArray(accounts.id, [...new Set(conversions.map((r) => r.accountId))]));
    const ownerOf = new Map(accs.map((a) => [a.id, a]));
    const cache = new Map<string, Map<string, number>>();
    for (const r of conversions) {
      const owner = ownerOf.get(r.accountId);
      if (!owner || r.destinationAmount === null || r.destinationCurrency === null) continue;
      const key = `${owner.ownerType}:${owner.ownerId}`;
      let p = cache.get(key);
      if (!p) cache.set(key, (p = await precisionsFor(db, owner)));
      const sp = p.get(r.currency);
      const dp = p.get(r.destinationCurrency);
      if (sp !== undefined && dp !== undefined) {
        rates.set(r.id, rateFromAmounts(r.amount, sp, r.destinationAmount, dp));
      }
    }
  }
  const repIds = [...new Set(rows.flatMap((r) => (r.repetitionId ? [r.repetitionId] : [])))];
  const rules = new Map<string, RepeatRule>();
  if (repIds.length > 0) {
    const reps = await db.select().from(repetitions).where(inArray(repetitions.id, repIds));
    for (const r of reps) {
      rules.set(r.id, { frequency: r.frequency, interval: r.interval, endDate: r.endDate });
    }
  }
  const creatorIds = [...new Set(rows.flatMap((r) => (r.createdBy ? [r.createdBy] : [])))];
  const creators = new Map<string, { id: string; username: string }>();
  if (creatorIds.length > 0) {
    const users = await db
      .select({ id: user.id, username: user.username, name: user.name })
      .from(user)
      .where(inArray(user.id, creatorIds));
    for (const u of users) creators.set(u.id, { id: u.id, username: u.username ?? u.name });
  }
  return rows.map((row) => ({
    row,
    tags: byTx.get(row.id) ?? [],
    rate: rates.get(row.id) ?? null,
    repeat: row.repetitionId ? (rules.get(row.repetitionId) ?? null) : null,
    creator: row.createdBy ? (creators.get(row.createdBy) ?? null) : null,
  }));
}

function canReadTransaction(
  actor: Actor,
  row: TransactionRow,
  accountById: Map<string, AccountRow>,
): boolean {
  return [row.accountId, row.destinationAccountId].some((id) => {
    const a = id ? accountById.get(id) : undefined;
    return a
      ? can(actor, 'read', { ownerType: a.ownerType, ownerId: a.ownerId, accountId: a.id })
      : false;
  });
}

export async function getTransaction(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
): Promise<TransactionDto> {
  const [row] = await ctx.db.select().from(transactions).where(eq(transactions.id, id));
  if (!row || row.skipped) throw new NotFoundError();
  const accs = await ctx.db
    .select()
    .from(accounts)
    .where(
      inArray(accounts.id, [
        row.accountId,
        ...(row.destinationAccountId ? [row.destinationAccountId] : []),
      ]),
    );
  if (!canReadTransaction(actor, row, new Map(accs.map((a) => [a.id, a]))))
    throw new NotFoundError();
  return (await hydrate(ctx.db, [row]))[0]!;
}

export interface ListFilter {
  from?: LocalDate | undefined;
  to?: LocalDate | undefined;
  accountId?: string | undefined;
  type?: TransactionType | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
}

export interface Page {
  items: TransactionDto[];
  nextCursor: string | null;
}

export async function listTransactions(
  ctx: ServiceContext,
  actor: Actor,
  f: ListFilter,
): Promise<Page> {
  const visible = await listAccounts(ctx, actor);
  let ids = visible.map((a) => a.id);
  if (f.accountId) ids = ids.filter((id) => id === f.accountId);
  if (ids.length === 0) return { items: [], nextCursor: null };

  const { timezone } = await getUserSettings(ctx.db, actor.userId);
  await ensureMaterialized(ctx, ids, timezone, f.to);
  const limit = Math.min(f.limit ?? DEFAULT_LIMIT, MAX_LIMIT);
  const conditions: (SQL | undefined)[] = [
    or(inArray(transactions.accountId, ids), inArray(transactions.destinationAccountId, ids)),
    eq(transactions.skipped, false),
    f.type ? eq(transactions.type, f.type) : undefined,
    f.from
      ? sql`${transactions.occurredAt} >= ${startOfLocalDay(f.from, timezone).toISOString()}::timestamptz`
      : undefined,
    f.to
      ? sql`${transactions.occurredAt} < ${endOfLocalDay(f.to, timezone).toISOString()}::timestamptz`
      : undefined,
    cursorPredicate(f.cursor),
  ];
  const rows = await ctx.db
    .select()
    .from(transactions)
    .where(and(...conditions))
    .orderBy(desc(transactions.occurredAt), desc(transactions.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  return {
    items: await hydrate(ctx.db, page),
    nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]!) : null,
  };
}

function normalizeTags(input: string[] | undefined): string[] {
  const out = new Set<string>();
  for (const t of input ?? []) {
    const name = t.trim();
    if (name) out.add(name);
  }
  return [...out];
}

async function balanceBefore(
  ctx: ServiceContext,
  accountId: string,
  currency: string,
  upTo: Date,
  excludeId: string,
): Promise<bigint> {
  const rows = await ctx.db
    .select()
    .from(transactions)
    .where(
      and(
        or(eq(transactions.accountId, accountId), eq(transactions.destinationAccountId, accountId)),
        eq(transactions.skipped, false),
      ),
    );
  const balances = computeBalances(rows.filter((r) => r.id !== excludeId).map(toRecord), upTo);
  return balances.get(accountId)?.get(currency) ?? 0n;
}

/** Validates the type-specific shape and returns the columns to store. */
async function buildValues(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
  input: TransactionInput,
  account: AccountRow,
  precisions: Map<string, number>,
) {
  const need = (cond: unknown, code: string, message: string) => {
    if (!cond) throw new ValidationError(code, message);
  };
  need(precisions.has(input.currency), 'unknown_currency', `Unknown currency ${input.currency}`);

  const base = {
    type: input.type,
    occurredAt: input.occurredAt,
    currency: input.currency,
    name: input.name?.trim() || null,
    notes: input.notes?.trim() || null,
    accountId: input.accountId,
    destinationAccountId: null as string | null,
    fee: null as bigint | null,
    destinationCurrency: null as string | null,
    destinationAmount: null as bigint | null,
    categoryId: null as string | null,
  };

  switch (input.type) {
    case 'expense':
    case 'earning': {
      need(
        input.amount !== undefined && input.amount >= 0n,
        'invalid_amount',
        'Amount cannot be negative',
      );
      let categoryId: string | null = null;
      if (input.categoryId) {
        const [cat] = await ctx.db
          .select()
          .from(categories)
          .where(eq(categories.id, input.categoryId));
        need(
          cat && cat.ownerType === account.ownerType && cat.ownerId === account.ownerId,
          'unknown_category',
          'Category not found',
        );
        need(
          cat!.kind === input.type,
          'category_kind_mismatch',
          `Category is not an ${input.type} category`,
        );
        need(!cat!.systemKey, 'system_category', 'System categories cannot be assigned');
        categoryId = cat!.id;
      }
      return { ...base, amount: input.amount!, categoryId };
    }
    case 'transfer': {
      need(
        input.amount !== undefined && input.amount > 0n,
        'invalid_amount',
        'Amount must be positive',
      );
      need(input.destinationAccountId, 'missing_destination', 'destinationAccountId is required');
      need(
        input.destinationAccountId !== input.accountId,
        'same_account',
        'Use a conversion within one account',
      );
      const fee = input.fee ?? 0n;
      need(fee >= 0n, 'invalid_fee', 'Fee cannot be negative');
      const destination = await loadAccount(ctx, actor, input.destinationAccountId!, 'write');
      if (destination.ownerType !== account.ownerType || destination.ownerId !== account.ownerId) {
        const destPrecisions = await precisionsFor(ctx.db, destination);
        need(
          destPrecisions.get(input.currency) === precisions.get(input.currency),
          'currency_mismatch',
          `Both owners need ${input.currency} with the same precision`,
        );
      }
      return {
        ...base,
        amount: input.amount!,
        destinationAccountId: input.destinationAccountId!,
        fee,
      };
    }
    case 'conversion': {
      need(
        input.amount !== undefined && input.amount > 0n,
        'invalid_amount',
        'Amount must be positive',
      );
      const destCurrency = input.destinationCurrency;
      need(destCurrency, 'missing_destination_currency', 'destinationCurrency is required');
      need(
        destCurrency !== input.currency,
        'same_currency',
        'Conversion needs two different currencies',
      );
      need(precisions.has(destCurrency!), 'unknown_currency', `Unknown currency ${destCurrency}`);
      let destinationAmount = input.destinationAmount;
      if (destinationAmount === undefined) {
        need(input.rate, 'missing_rate', 'Provide destinationAmount or rate');
        destinationAmount = convertAmount(
          input.amount!,
          precisions.get(input.currency)!,
          input.rate!,
          precisions.get(destCurrency!)!,
        );
      }
      need(destinationAmount > 0n, 'invalid_amount', 'Destination amount must be positive');
      return {
        ...base,
        amount: input.amount!,
        destinationCurrency: destCurrency!,
        destinationAmount,
      };
    }
    case 'adjustment': {
      let amount = input.amount;
      if (input.targetBalance !== undefined) {
        const current = await balanceBefore(ctx, account.id, input.currency, input.occurredAt, id);
        amount = input.targetBalance - current;
      }
      need(amount !== undefined, 'invalid_amount', 'Provide amount or targetBalance');
      need(amount !== 0n, 'zero_adjustment', 'Balance already matches');
      return { ...base, amount: amount! };
    }
  }
}

export async function upsertTransaction(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
  input: TransactionInput,
  scope: Scope = 'this',
): Promise<{ dto: TransactionDto; created: boolean; previous: TransactionRow | null }> {
  const [peek] = await ctx.db.select().from(transactions).where(eq(transactions.id, id));
  if (peek?.skipped) throw new NotFoundError();
  if (peek) {
    await loadAccount(ctx, actor, peek.accountId, 'write');
    if (peek.destinationAccountId)
      await loadAccount(ctx, actor, peek.destinationAccountId, 'write');
  }
  const account = await loadAccount(ctx, actor, input.accountId, 'write');
  const precisions = await precisionsFor(ctx.db, account);
  const values: TxValues = await buildValues(ctx, actor, id, input, account, precisions);
  const tagNames = normalizeTags(input.tags);
  const now = ctx.now();
  const { timezone } = await getUserSettings(ctx.db, actor.userId);
  const repeat: RepeatRule | undefined = input.repeat && {
    frequency: input.repeat.frequency,
    interval: input.repeat.interval ?? 1,
    endDate: input.repeat.endDate ?? null,
  };
  if (repeat && input.type === 'adjustment') {
    throw new ValidationError('adjustment_not_repeatable', 'Balance adjustments cannot repeat');
  }

  if (!peek) {
    await ctx.db.transaction(async (tx) => {
      const series = repeat
        ? await createSeries(tx, account, values, tagNames, repeat, timezone, now, actor.userId)
        : undefined;
      await tx.insert(transactions).values({
        id,
        ...values,
        ...series,
        createdBy: actor.userId,
        createdAt: now,
        updatedAt: now,
      });
      await setTags(tx, account, [id], tagNames, now);
    });
    return { dto: await getTransaction(ctx, actor, id), created: true, previous: null };
  }

  await ctx.db.transaction(async (tx) => {
    const [cur] = await tx.select().from(transactions).where(eq(transactions.id, id)).for('update');
    if (!cur || cur.skipped) throw new NotFoundError();
    const [rep] = cur.repetitionId
      ? await tx
          .select()
          .from(repetitions)
          .where(eq(repetitions.id, cur.repetitionId))
          .for('update')
      : [];
    const currentTags = (await hydrate(tx, [cur]))[0]!.tags;
    const sameTags =
      JSON.stringify([...currentTags].sort()) === JSON.stringify([...tagNames].sort());
    const repeatChanged = rep
      ? scope !== 'this' && repeat !== undefined && !sameRule(rep, repeat)
      : repeat !== undefined;
    const unchanged = sameValues(cur, values) && sameTags && !repeatChanged;
    if (resolveWrite(cur, input.updatedAt, unchanged) === 'replay') return;

    if (rep && scope !== 'this') {
      await editSeries(tx, { rep, target: cur, scope, values, tagNames, repeat, timezone, now });
      return;
    }
    const series =
      !rep && repeat
        ? await createSeries(tx, account, values, tagNames, repeat, timezone, now, actor.userId)
        : undefined;
    const updated = await tx
      .update(transactions)
      .set({ ...values, ...series, ...(rep ? { detached: true } : {}), updatedAt: now })
      .where(and(eq(transactions.id, id), eq(transactions.updatedAt, cur.updatedAt)))
      .returning({ id: transactions.id });
    if (updated.length === 0) throw staleWriteError(cur);
    await setTags(tx, account, [id], tagNames, now);
  });
  return { dto: await getTransaction(ctx, actor, id), created: false, previous: peek };
}

/** Deletes a transaction; for a series occurrence `scope` picks skip-one, this-and-future or all. */
export async function deleteTransaction(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
  scope: Scope = 'this',
): Promise<void> {
  const [row] = await ctx.db.select().from(transactions).where(eq(transactions.id, id));
  if (!row || row.skipped) throw new NotFoundError();
  await loadAccount(ctx, actor, row.accountId, 'write');
  if (row.destinationAccountId) await loadAccount(ctx, actor, row.destinationAccountId, 'write');
  const now = ctx.now();
  await ctx.db.transaction(async (tx) => {
    const [cur] = await tx.select().from(transactions).where(eq(transactions.id, id)).for('update');
    if (!cur || cur.skipped) throw new NotFoundError();
    const [rep] = cur.repetitionId
      ? await tx
          .select()
          .from(repetitions)
          .where(eq(repetitions.id, cur.repetitionId))
          .for('update')
      : [];
    if (!rep) {
      await tx.delete(transactions).where(eq(transactions.id, id));
      return;
    }
    await deleteFromSeries(tx, rep, cur, scope, now);
  });
}
