import {
  computeBalances,
  convertAmount,
  rateFromAmounts,
  startOfLocalDay,
  endOfLocalDay,
  type LocalDate,
  type TransactionRecord,
  type TransactionType,
} from '@kitchen-table/domain';
import { and, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { can, type Actor, type OwnerRef } from '../authz';
import { DEFAULT_LIMIT, MAX_LIMIT, resolveWrite, sameValues } from '../concurrency';
import type { ServiceContext } from '../context';
import type { Db } from '../db';
import { accounts, categories, tags, transactionTags, transactions } from '../db/schema';
import { NotFoundError, ValidationError } from '../errors';
import { listAccounts, loadAccount, type AccountRow } from './accounts';
import { precisionsFor } from './currencies';
import { getUserSettings } from './settings';

export type TransactionRow = typeof transactions.$inferSelect;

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
  updatedAt?: string | undefined;
}

export interface TransactionDto {
  row: TransactionRow;
  tags: string[];
  /** Conversion only: destination units per source unit. */
  rate: string | null;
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
  return rows.map((row) => ({
    row,
    tags: byTx.get(row.id) ?? [],
    rate: rates.get(row.id) ?? null,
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
  if (!row) throw new NotFoundError();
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
  const limit = Math.min(f.limit ?? DEFAULT_LIMIT, MAX_LIMIT);
  const conditions: (SQL | undefined)[] = [
    or(inArray(transactions.accountId, ids), inArray(transactions.destinationAccountId, ids)),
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

async function upsertTags(
  tx: Db,
  owner: OwnerRef,
  transactionId: string,
  names: string[],
  now: Date,
): Promise<void> {
  await tx.delete(transactionTags).where(eq(transactionTags.transactionId, transactionId));
  if (names.length === 0) return;
  await tx
    .insert(tags)
    .values(
      names.map((name) => ({
        ownerType: owner.ownerType,
        ownerId: owner.ownerId,
        name,
        updatedAt: now,
      })),
    )
    .onConflictDoNothing();
  const rows = await tx
    .select({ id: tags.id })
    .from(tags)
    .where(
      and(
        eq(tags.ownerType, owner.ownerType),
        eq(tags.ownerId, owner.ownerId),
        inArray(tags.name, names),
      ),
    );
  await tx.insert(transactionTags).values(rows.map((t) => ({ transactionId, tagId: t.id })));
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
      or(eq(transactions.accountId, accountId), eq(transactions.destinationAccountId, accountId)),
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
        input.amount !== undefined && input.amount > 0n,
        'invalid_amount',
        'Amount must be positive',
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
      await loadAccount(ctx, actor, input.destinationAccountId!, 'write');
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
): Promise<{ dto: TransactionDto; created: boolean }> {
  const [existing] = await ctx.db.select().from(transactions).where(eq(transactions.id, id));
  if (existing) await loadAccount(ctx, actor, existing.accountId, 'write');
  const account = await loadAccount(ctx, actor, input.accountId, 'write');
  const precisions = await precisionsFor(ctx.db, account);
  const values = await buildValues(ctx, actor, id, input, account, precisions);
  const tagNames = normalizeTags(input.tags);
  const now = ctx.now();

  if (!existing) {
    await ctx.db.transaction(async (tx) => {
      await tx.insert(transactions).values({ id, ...values, createdAt: now, updatedAt: now });
      await upsertTags(tx, account, id, tagNames, now);
    });
    return { dto: await getTransaction(ctx, actor, id), created: true };
  }

  const currentTags = (await hydrate(ctx.db, [existing]))[0]!.tags;
  const unchanged =
    sameValues(existing, values) &&
    JSON.stringify([...currentTags].sort()) === JSON.stringify([...tagNames].sort());
  if (resolveWrite(existing, input.updatedAt, unchanged) === 'update') {
    await ctx.db.transaction(async (tx) => {
      await tx
        .update(transactions)
        .set({ ...values, updatedAt: now })
        .where(eq(transactions.id, id));
      await upsertTags(tx, account, id, tagNames, now);
    });
  }
  return { dto: await getTransaction(ctx, actor, id), created: false };
}

export async function deleteTransaction(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
): Promise<void> {
  const [row] = await ctx.db.select().from(transactions).where(eq(transactions.id, id));
  if (!row) throw new NotFoundError();
  await loadAccount(ctx, actor, row.accountId, 'write');
  await ctx.db.delete(transactions).where(eq(transactions.id, id));
}
