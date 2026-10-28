import {
  addDays,
  compareDates,
  localDateOf,
  localTimeOf,
  occurrencesBetween,
  type Frequency,
  type LocalDate,
} from '@kitchen-table/domain';
import { and, eq, gte, inArray, ne, or, sql } from 'drizzle-orm';
import type { OwnerRef } from '../authz';
import type { Db } from '../db';
import { repetitions, transactions, type RepetitionTemplate } from '../db/schema';
import { ValidationError } from '../errors';
import { minDate, type RepetitionRow } from './recurrence';
import { setTags } from './tags';

export type Scope = 'this' | 'future' | 'all';

export interface RepeatRule {
  frequency: Frequency;
  interval: number;
  endDate: LocalDate | null;
}

/** Columns of a transaction as built from user input. */
export type TxValues = Omit<
  typeof transactions.$inferInsert,
  'id' | 'createdAt' | 'updatedAt' | 'repetitionId' | 'occurrenceDate' | 'detached' | 'skipped'
> & { occurredAt: Date; amount: bigint };

const big = (v: bigint | null | undefined) => (v === null || v === undefined ? null : v.toString());

function templateOf(v: TxValues, tags: string[]): RepetitionTemplate {
  if (v.type === 'adjustment') {
    throw new ValidationError('adjustment_not_repeatable', 'Balance adjustments cannot repeat');
  }
  return {
    type: v.type,
    currency: v.currency,
    amount: v.amount.toString(),
    name: v.name ?? null,
    notes: v.notes ?? null,
    tags,
    fee: big(v.fee),
    destinationCurrency: v.destinationCurrency ?? null,
    destinationAmount: big(v.destinationAmount),
    categoryId: v.categoryId ?? null,
  };
}

/** Columns that every non-detached occurrence receives on a bulk edit (not the time). */
const sharedColumns = (v: TxValues) => ({
  type: v.type,
  currency: v.currency,
  amount: v.amount,
  name: v.name ?? null,
  notes: v.notes ?? null,
  accountId: v.accountId,
  destinationAccountId: v.destinationAccountId ?? null,
  fee: v.fee ?? null,
  destinationCurrency: v.destinationCurrency ?? null,
  destinationAmount: v.destinationAmount ?? null,
  categoryId: v.categoryId ?? null,
});

export const sameRule = (rep: RepetitionRow, r: RepeatRule): boolean =>
  rep.frequency === r.frequency && rep.interval === r.interval && rep.endDate === r.endDate;

function assertRule(rule: RepeatRule, startDate: LocalDate): void {
  if (!Number.isInteger(rule.interval) || rule.interval < 1) {
    throw new ValidationError('invalid_interval', 'interval must be a positive integer');
  }
  if (rule.endDate !== null && compareDates(rule.endDate, startDate) < 0) {
    throw new ValidationError(
      'invalid_end_date',
      'The end date cannot precede the first occurrence',
    );
  }
}

/** Starts a series whose first occurrence is the transaction being written. */
export async function createSeries(
  tx: Db,
  owner: OwnerRef,
  values: TxValues,
  tagNames: string[],
  rule: RepeatRule,
  timezone: string,
  now: Date,
  createdBy: string,
): Promise<{ repetitionId: string; occurrenceDate: LocalDate }> {
  const startDate = localDateOf(values.occurredAt, timezone);
  assertRule(rule, startDate);
  const [rep] = await tx
    .insert(repetitions)
    .values({
      ownerType: owner.ownerType,
      ownerId: owner.ownerId,
      accountId: values.accountId,
      destinationAccountId: values.destinationAccountId ?? null,
      frequency: rule.frequency,
      interval: rule.interval,
      startDate,
      endDate: rule.endDate,
      timeZone: timezone,
      localTime: localTimeOf(values.occurredAt, timezone),
      materializedThrough: startDate,
      template: templateOf(values, tagNames),
      createdBy,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: repetitions.id });
  return { repetitionId: rep!.id, occurrenceDate: startDate };
}

export interface SeriesEdit {
  rep: RepetitionRow;
  target: typeof transactions.$inferSelect;
  scope: 'future' | 'all';
  values: TxValues;
  tagNames: string[];
  /** New rule; omitted keeps the current one. */
  repeat: RepeatRule | undefined;
  timezone: string;
  now: Date;
}

/** Applies an edit of one occurrence to the whole series (`all`) or from it on (`future`). */
export async function editSeries(tx: Db, p: SeriesEdit): Promise<void> {
  const { target, values, now } = p;
  const day = target.occurrenceDate!;
  const split = p.scope === 'future' && compareDates(day, p.rep.startDate) > 0;
  const rule: RepeatRule = p.repeat ?? {
    frequency: p.rep.frequency,
    interval: p.rep.interval,
    endDate: p.rep.endDate,
  };
  const ruleChanged = !sameRule(p.rep, rule);
  const startDate = split && ruleChanged ? day : p.rep.startDate;
  assertRule(rule, startDate);

  const localTime = localTimeOf(values.occurredAt, p.timezone);
  const timeChanged = localTime !== p.rep.localTime || p.timezone !== p.rep.timeZone;
  const repFields = {
    accountId: values.accountId,
    destinationAccountId: values.destinationAccountId ?? null,
    frequency: rule.frequency,
    interval: rule.interval,
    endDate: rule.endDate,
    timeZone: p.timezone,
    localTime,
    template: templateOf(values, p.tagNames),
    updatedAt: now,
  };

  let rep: RepetitionRow;
  if (split) {
    const before = addDays(day, -1);
    await tx
      .update(repetitions)
      .set({
        endDate: before,
        materializedThrough: p.rep.materializedThrough
          ? minDate(p.rep.materializedThrough, before)
          : null,
        updatedAt: now,
      })
      .where(eq(repetitions.id, p.rep.id));
    const [created] = await tx
      .insert(repetitions)
      .values({
        ownerType: p.rep.ownerType,
        ownerId: p.rep.ownerId,
        createdBy: p.rep.createdBy,
        ...repFields,
        startDate,
        materializedThrough: ruleChanged ? null : p.rep.materializedThrough,
        createdAt: now,
      })
      .returning();
    rep = created!;
    await tx
      .update(transactions)
      .set({ repetitionId: rep.id })
      .where(and(eq(transactions.repetitionId, p.rep.id), gte(transactions.occurrenceDate, day)));
  } else {
    const [updated] = await tx
      .update(repetitions)
      .set({
        ...repFields,
        ...(ruleChanged ? { materializedThrough: null } : {}),
      })
      .where(eq(repetitions.id, p.rep.id))
      .returning();
    rep = updated!;
  }

  let targetDetached = false;
  if (ruleChanged) {
    const candidates = await tx
      .select({ id: transactions.id, date: transactions.occurrenceDate })
      .from(transactions)
      .where(
        and(
          eq(transactions.repetitionId, rep.id),
          eq(transactions.detached, false),
          eq(transactions.skipped, false),
        ),
      );
    if (candidates.length > 0) {
      const last = candidates.reduce((m, c) => (c.date! > m ? c.date! : m), candidates[0]!.date!);
      const valid = new Set(occurrencesBetween({ ...rule, startDate }, startDate, last));
      const stale = candidates.filter((c) => !valid.has(c.date!));
      targetDetached = stale.some((c) => c.id === target.id);
      const removable = stale.filter((c) => c.id !== target.id).map((c) => c.id);
      for (let i = 0; i < removable.length; i += 1000) {
        await tx.delete(transactions).where(inArray(transactions.id, removable.slice(i, i + 1000)));
      }
    }
  }

  const live = and(
    eq(transactions.repetitionId, rep.id),
    eq(transactions.detached, false),
    eq(transactions.skipped, false),
    ne(transactions.id, target.id),
  );
  await tx
    .update(transactions)
    .set({
      ...sharedColumns(values),
      ...(timeChanged
        ? {
            occurredAt: sql`((${transactions.occurrenceDate} + ${localTime}::time) at time zone ${p.timezone})`,
          }
        : {}),
      updatedAt: now,
    })
    .where(live);
  await tx
    .update(transactions)
    .set({
      ...sharedColumns(values),
      occurredAt: values.occurredAt,
      repetitionId: rep.id,
      detached: targetDetached,
      updatedAt: now,
    })
    .where(eq(transactions.id, target.id));

  const affected = await tx
    .select({ id: transactions.id })
    .from(transactions)
    .where(or(live, eq(transactions.id, target.id)));
  await setTags(
    tx,
    rep,
    affected.map((r) => r.id),
    p.tagNames,
    now,
  );
}

/** Removes occurrences of a series. `this` skips one; detached occurrences survive bulk deletes. */
export async function deleteFromSeries(
  tx: Db,
  rep: RepetitionRow,
  target: typeof transactions.$inferSelect,
  scope: Scope,
  now: Date,
): Promise<void> {
  const day = target.occurrenceDate!;
  if (scope === 'this') {
    await tx
      .update(transactions)
      .set({ skipped: true, updatedAt: now })
      .where(eq(transactions.id, target.id));
    return;
  }
  const whole = scope === 'all' || compareDates(day, rep.startDate) <= 0;
  const inScope = whole
    ? eq(transactions.repetitionId, rep.id)
    : and(eq(transactions.repetitionId, rep.id), gte(transactions.occurrenceDate, day));
  await tx
    .delete(transactions)
    .where(
      or(
        eq(transactions.id, target.id),
        and(inScope, or(eq(transactions.skipped, true), eq(transactions.detached, false))),
      ),
    );
  // What is left are detached occurrences: they become ordinary transactions.
  await tx
    .update(transactions)
    .set({ repetitionId: null, occurrenceDate: null, detached: false })
    .where(inScope);
  if (whole) {
    await tx.delete(repetitions).where(eq(repetitions.id, rep.id));
  } else {
    const before = addDays(day, -1);
    await tx
      .update(repetitions)
      .set({
        endDate: before,
        materializedThrough: rep.materializedThrough
          ? minDate(rep.materializedThrough, before)
          : null,
        updatedAt: now,
      })
      .where(eq(repetitions.id, rep.id));
  }
}
