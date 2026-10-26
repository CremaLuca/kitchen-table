import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { assertCan, type Actor, type OwnerRef } from '../authz';
import { resolveWrite, sameValues } from '../concurrency';
import type { ServiceContext } from '../context';
import type { Db } from '../db';
import { accounts, currencies, repetitions, transactions } from '../db/schema';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import { readableCurrencies } from './visibility';

export type CurrencyRow = typeof currencies.$inferSelect;

export const CUSTOM_CODE_RE = /^[A-Z][A-Z0-9_]{1,9}$/;

export async function listCurrencies(ctx: ServiceContext, actor: Actor): Promise<CurrencyRow[]> {
  return ctx.db.select().from(currencies).where(readableCurrencies(actor)).orderBy(currencies.code);
}

export async function precisionsFor(db: Db, owner: OwnerRef): Promise<Map<string, number>> {
  const rows = await db
    .select({ code: currencies.code, precision: currencies.precision })
    .from(currencies)
    .where(and(eq(currencies.ownerType, owner.ownerType), eq(currencies.ownerId, owner.ownerId)));
  return new Map(rows.map((r) => [r.code, r.precision]));
}

async function isInUse(db: Db, owner: OwnerRef, code: string): Promise<boolean> {
  const ownedAccounts = db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.ownerType, owner.ownerType), eq(accounts.ownerId, owner.ownerId)));
  const used = await db
    .select({ one: sql`1` })
    .from(transactions)
    .where(
      and(
        or(
          inArray(transactions.accountId, ownedAccounts),
          inArray(transactions.destinationAccountId, ownedAccounts),
        ),
        or(eq(transactions.currency, code), eq(transactions.destinationCurrency, code)),
      ),
    )
    .limit(1);
  if (used.length > 0) return true;
  const inSeries = await db
    .select({ one: sql`1` })
    .from(repetitions)
    .where(
      and(
        eq(repetitions.ownerType, owner.ownerType),
        eq(repetitions.ownerId, owner.ownerId),
        sql`(${repetitions.template}->>'currency' = ${code} or ${repetitions.template}->>'destinationCurrency' = ${code})`,
      ),
    )
    .limit(1);
  if (inSeries.length > 0) return true;
  const asDefault = await db
    .select({ one: sql`1` })
    .from(accounts)
    .where(
      and(
        eq(accounts.ownerType, owner.ownerType),
        eq(accounts.ownerId, owner.ownerId),
        eq(accounts.defaultCurrency, code),
      ),
    )
    .limit(1);
  return asDefault.length > 0;
}

export interface CurrencyInput {
  name: string;
  precision: number;
  updatedAt?: string | undefined;
}

export async function upsertCurrency(
  ctx: ServiceContext,
  actor: Actor,
  owner: OwnerRef,
  code: string,
  input: CurrencyInput,
): Promise<CurrencyRow> {
  assertCan(actor, 'write', owner);
  const now = ctx.now();
  const [existing] = await ctx.db
    .select()
    .from(currencies)
    .where(
      and(
        eq(currencies.ownerType, owner.ownerType),
        eq(currencies.ownerId, owner.ownerId),
        eq(currencies.code, code),
      ),
    );

  if (!existing) {
    if (!CUSTOM_CODE_RE.test(code)) {
      throw new ValidationError('invalid_currency_code', 'Code must be 2-10 chars: A-Z, 0-9, _');
    }
    const [row] = await ctx.db
      .insert(currencies)
      .values({ ...owner, code, name: input.name, precision: input.precision, isCustom: true })
      .returning();
    return row!;
  }

  const values = { name: input.name, precision: input.precision };
  if (resolveWrite(existing, input.updatedAt, sameValues(existing, values)) === 'replay')
    return existing;
  if (existing.precision !== input.precision && (await isInUse(ctx.db, owner, code))) {
    throw new ConflictError(
      'currency_in_use',
      'Precision cannot change once the currency is in use',
    );
  }
  const [row] = await ctx.db
    .update(currencies)
    .set({ ...values, updatedAt: now })
    .where(eq(currencies.id, existing.id))
    .returning();
  return row!;
}

export async function deleteCurrency(
  ctx: ServiceContext,
  actor: Actor,
  owner: OwnerRef,
  code: string,
): Promise<void> {
  assertCan(actor, 'manage', owner);
  const [existing] = await ctx.db
    .select()
    .from(currencies)
    .where(
      and(
        eq(currencies.ownerType, owner.ownerType),
        eq(currencies.ownerId, owner.ownerId),
        eq(currencies.code, code),
      ),
    );
  if (!existing) throw new NotFoundError();
  if (await isInUse(ctx.db, owner, code)) {
    throw new ConflictError('currency_in_use', 'Currency is used by accounts or transactions');
  }
  await ctx.db.delete(currencies).where(eq(currencies.id, existing.id));
}
