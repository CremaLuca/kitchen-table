import {
  addDays,
  compareDates,
  localDateOf,
  occurrencesBetween,
  zonedDateTimeToInstant,
  type LocalDate,
  type RecurrenceRule,
} from '@kitchen-table/domain';
import { and, eq, inArray, isNull, lt, lte, or } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { ServiceContext } from '../context';
import type { Db } from '../db';
import { repetitions, transactions } from '../db/schema';
import { setTags } from './tags';

export type RepetitionRow = typeof repetitions.$inferSelect;

/** Hard cap for any generation, and the default reach of reads that name no end date. */
export const MAX_HORIZON_DAYS = 3650;
export const DEFAULT_HORIZON_DAYS = 365;

export const minDate = (a: LocalDate, b: LocalDate): LocalDate => (compareDates(a, b) <= 0 ? a : b);
export const maxDate = (a: LocalDate, b: LocalDate): LocalDate => (compareDates(a, b) >= 0 ? a : b);

/** Last day to generate for a read: the requested day, else a year ahead, never past 10 years. */
export function horizon(today: LocalDate, requested?: LocalDate): LocalDate {
  return minDate(
    requested ?? addDays(today, DEFAULT_HORIZON_DAYS),
    addDays(today, MAX_HORIZON_DAYS),
  );
}

export const ruleOf = (r: RepetitionRow): RecurrenceRule => ({
  frequency: r.frequency,
  interval: r.interval,
  startDate: r.startDate,
  endDate: r.endDate,
});

const CHUNK = 500;

/** Generates the missing occurrences of one series; idempotent and serialized by a row lock. */
export async function materializeSeries(
  tx: Db,
  id: string,
  through: LocalDate,
  now: Date,
): Promise<void> {
  const [rep] = await tx.select().from(repetitions).where(eq(repetitions.id, id)).for('update');
  if (!rep) return;
  const last = rep.endDate ? minDate(through, rep.endDate) : through;
  const from = rep.materializedThrough ? addDays(rep.materializedThrough, 1) : rep.startDate;
  if (compareDates(from, last) > 0) return;

  const t = rep.template;
  const dates = occurrencesBetween(ruleOf(rep), from, last);
  for (let i = 0; i < dates.length; i += CHUNK) {
    const rows = dates.slice(i, i + CHUNK).map((date) => ({
      id: randomUUID(),
      type: t.type,
      occurredAt: zonedDateTimeToInstant(date, rep.localTime, rep.timeZone),
      currency: t.currency,
      amount: BigInt(t.amount),
      name: t.name,
      notes: t.notes,
      accountId: rep.accountId,
      destinationAccountId: rep.destinationAccountId,
      fee: t.fee === null ? null : BigInt(t.fee),
      destinationCurrency: t.destinationCurrency,
      destinationAmount: t.destinationAmount === null ? null : BigInt(t.destinationAmount),
      categoryId: t.categoryId,
      repetitionId: rep.id,
      occurrenceDate: date,
      createdBy: rep.createdBy,
      createdAt: now,
      updatedAt: now,
    }));
    const inserted = await tx
      .insert(transactions)
      .values(rows)
      .onConflictDoNothing()
      .returning({ id: transactions.id });
    await setTags(
      tx,
      rep,
      inserted.map((r) => r.id),
      t.tags,
      now,
      false,
    );
  }
  await tx.update(repetitions).set({ materializedThrough: last }).where(eq(repetitions.id, rep.id));
}

/**
 * Makes sure every series touching `accountIds` has its occurrences up to the horizon of a read.
 * Reads without an end date pass `requested` undefined.
 */
export async function ensureMaterialized(
  ctx: ServiceContext,
  accountIds: string[],
  timezone: string,
  requested?: LocalDate,
): Promise<void> {
  if (accountIds.length === 0) return;
  const through = horizon(localDateOf(ctx.now(), timezone), requested);
  const due = await ctx.db
    .select({ id: repetitions.id })
    .from(repetitions)
    .where(
      and(
        or(
          inArray(repetitions.accountId, accountIds),
          inArray(repetitions.destinationAccountId, accountIds),
        ),
        lte(repetitions.startDate, through),
        or(isNull(repetitions.materializedThrough), lt(repetitions.materializedThrough, through)),
        or(
          isNull(repetitions.endDate),
          isNull(repetitions.materializedThrough),
          lt(repetitions.materializedThrough, repetitions.endDate),
        ),
      ),
    );
  for (const { id } of due) {
    await ctx.db.transaction((tx) => materializeSeries(tx, id, through, ctx.now()));
  }
}
