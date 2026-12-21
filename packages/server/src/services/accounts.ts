import { normalizeAccountType } from '@kitchen-table/domain';
import { and, eq, or, sql } from 'drizzle-orm';
import { assertCan, can, type Actor, type OwnerRef } from '../authz';
import { resolveWrite, sameValues } from '../concurrency';
import type { ServiceContext } from '../context';
import { accounts, budgets, shares, transactions } from '../db/schema';
import { NotFoundError, ValidationError } from '../errors';
import { precisionsFor } from './currencies';
import { readableAccounts } from './visibility';

export type AccountRow = typeof accounts.$inferSelect;

export interface AccountInput {
  name: string;
  type: string;
  description?: string | null | undefined;
  defaultCurrency: string;
  hidden?: boolean | undefined;
  /** Signed minor units of `defaultCurrency`; only used when the account is created. */
  initialBalance?: bigint | undefined;
  updatedAt?: string | undefined;
}

export async function listAccounts(ctx: ServiceContext, actor: Actor): Promise<AccountRow[]> {
  const rows = await ctx.db
    .select()
    .from(accounts)
    .where(readableAccounts(actor))
    .orderBy(accounts.type, accounts.name);
  return rows.filter((a) => can(actor, 'read', { ...a, accountId: a.id }));
}

/** Loads an account the actor may use for `action`; hides accounts the actor cannot read. */
export async function loadAccount(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
  action: 'read' | 'write' | 'manage',
): Promise<AccountRow> {
  const [row] = await ctx.db.select().from(accounts).where(eq(accounts.id, id));
  if (!row) throw new NotFoundError();
  assertCan(actor, action, { ownerType: row.ownerType, ownerId: row.ownerId, accountId: row.id });
  return row;
}

export async function upsertAccount(
  ctx: ServiceContext,
  actor: Actor,
  owner: OwnerRef,
  id: string,
  input: AccountInput,
): Promise<AccountRow> {
  const [existing] = await ctx.db.select().from(accounts).where(eq(accounts.id, id));
  const now = ctx.now();
  const effectiveOwner: OwnerRef = existing ?? owner;
  assertCan(actor, 'write', { ...effectiveOwner, accountId: id });

  const precisions = await precisionsFor(ctx.db, effectiveOwner);
  if (!precisions.has(input.defaultCurrency)) {
    throw new ValidationError('unknown_currency', `Unknown currency ${input.defaultCurrency}`);
  }

  const values = {
    name: input.name,
    type: normalizeAccountType(input.type),
    description: input.description ?? null,
    defaultCurrency: input.defaultCurrency,
    hidden: input.hidden ?? false,
  };

  if (!existing) {
    return ctx.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(accounts)
        .values({ id, ownerType: owner.ownerType, ownerId: owner.ownerId, ...values })
        .returning();
      if (input.initialBalance !== undefined && input.initialBalance !== 0n) {
        await tx.insert(transactions).values({
          type: 'adjustment',
          occurredAt: now,
          currency: input.defaultCurrency,
          amount: input.initialBalance,
          accountId: id,
          name: null,
          notes: null,
          createdBy: actor.userId,
        });
      }
      return row!;
    });
  }

  if (resolveWrite(existing, input.updatedAt, sameValues(existing, values)) === 'replay')
    return existing;
  const [row] = await ctx.db
    .update(accounts)
    .set({ ...values, updatedAt: now })
    .where(eq(accounts.id, id))
    .returning();
  return row!;
}

/** Number of transactions deleting the account would remove, transfers to it included. */
export async function accountTransactionCount(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
): Promise<number> {
  await loadAccount(ctx, actor, id, 'manage');
  const [row] = await ctx.db
    .select({ n: sql<number>`count(*)::int` })
    .from(transactions)
    .where(or(eq(transactions.accountId, id), eq(transactions.destinationAccountId, id)));
  return row?.n ?? 0;
}

/** Permanently removes the account and, by cascade, every transaction that touches it. */
export async function deleteAccount(ctx: ServiceContext, actor: Actor, id: string): Promise<void> {
  const account = await loadAccount(ctx, actor, id, 'manage');
  await ctx.db.transaction(async (tx) => {
    await tx
      .update(budgets)
      .set({ accountIds: sql`array_remove(${budgets.accountIds}, ${id}::uuid)` })
      .where(and(eq(budgets.ownerType, account.ownerType), eq(budgets.ownerId, account.ownerId)));
    if (account.ownerType === 'user') {
      // A share left without accounts would grant nothing, so it goes away.
      await tx
        .update(shares)
        .set({ accountIds: sql`array_remove(${shares.accountIds}, ${id}::uuid)` })
        .where(eq(shares.ownerUserId, account.ownerId));
      await tx
        .delete(shares)
        .where(
          and(eq(shares.ownerUserId, account.ownerId), sql`cardinality(${shares.accountIds}) = 0`),
        );
    }
    await tx.delete(accounts).where(eq(accounts.id, id));
  });
}
