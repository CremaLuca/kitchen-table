import {
  budgetPeriod,
  budgetRows,
  endOfLocalDay,
  formatAmount,
  localDateOf,
  startOfLocalDay,
  validateBudgetItems,
  type BudgetRow,
  type LocalDate,
  type Periodicity,
} from '@kitchen-table/domain';
import { and, eq } from 'drizzle-orm';
import { assertCan, type Actor, type OwnerRef } from '../authz';
import { resolveWrite } from '../concurrency';
import type { ServiceContext } from '../context';
import { budgetItems, budgets, categories } from '../db/schema';
import { NotFoundError, ValidationError } from '../errors';
import { accountScope, loadFlowRecords } from './reports';
import { precisionsFor } from './currencies';
import { ensureMaterialized } from './recurrence';
import { getUserSettings } from './settings';

export interface BudgetItemInput {
  categoryId: string | null;
  currency: string;
  amount: bigint;
}

export interface BudgetInput {
  periodicity: Periodicity;
  /** null = all non-hidden accounts */
  accountIds?: string[] | null | undefined;
  items: BudgetItemInput[];
  updatedAt?: string | undefined;
}

export interface BudgetDto {
  ownerType: OwnerRef['ownerType'];
  ownerId: string;
  periodicity: Periodicity;
  accountIds: string[] | null;
  items: BudgetItemInput[];
  createdAt: Date;
  updatedAt: Date;
}

const itemKey = (i: BudgetItemInput) => `${i.categoryId ?? ''}|${i.currency}|${i.amount}`;

async function load(ctx: ServiceContext, owner: OwnerRef) {
  const [budget] = await ctx.db
    .select()
    .from(budgets)
    .where(and(eq(budgets.ownerType, owner.ownerType), eq(budgets.ownerId, owner.ownerId)));
  if (!budget) return null;
  const items = await ctx.db.select().from(budgetItems).where(eq(budgetItems.budgetId, budget.id));
  return {
    budget,
    items: items
      .map((i) => ({ categoryId: i.categoryId, currency: i.currency, amount: i.amount }))
      .sort((a, b) => itemKey(a).localeCompare(itemKey(b))),
  };
}

const toDto = (b: NonNullable<Awaited<ReturnType<typeof load>>>): BudgetDto => ({
  ownerType: b.budget.ownerType,
  ownerId: b.budget.ownerId,
  periodicity: b.budget.periodicity,
  accountIds: b.budget.accountIds,
  items: b.items,
  createdAt: b.budget.createdAt,
  updatedAt: b.budget.updatedAt,
});

export async function getBudget(
  ctx: ServiceContext,
  actor: Actor,
  owner: OwnerRef,
): Promise<BudgetDto> {
  assertCan(actor, 'read', owner);
  const found = await load(ctx, owner);
  if (!found) throw new NotFoundError('No budget defined');
  return toDto(found);
}

export async function putBudget(
  ctx: ServiceContext,
  actor: Actor,
  owner: OwnerRef,
  input: BudgetInput,
): Promise<BudgetDto> {
  assertCan(actor, 'write', owner);

  const cats = await ctx.db
    .select()
    .from(categories)
    .where(and(eq(categories.ownerType, owner.ownerType), eq(categories.ownerId, owner.ownerId)));
  const expenseCats = cats.filter((c) => c.kind === 'expense' && !c.systemKey);
  const precisions = await precisionsFor(ctx.db, owner);
  const issues = validateBudgetItems(
    input.items,
    expenseCats.map((c) => ({ id: c.id, parentId: c.parentId })),
  );
  const first = issues[0];
  if (first?.code === 'children_exceed_parent') {
    const name = cats.find((c) => c.id === first.categoryId)?.name ?? '';
    const children = new Set(cats.filter((c) => c.parentId === first.categoryId).map((c) => c.id));
    const sum = input.items
      .filter((i) => i.currency === first.currency && children.has(i.categoryId ?? ''))
      .reduce((total, i) => total + i.amount, 0n);
    const limit = input.items.find(
      (i) => i.categoryId === first.categoryId && i.currency === first.currency,
    )?.amount;
    const fmt = (v: bigint | undefined) =>
      `${formatAmount(v ?? 0n, precisions.get(first.currency) ?? 2)} ${first.currency}`;
    throw new ValidationError(
      'budget_children_exceed_parent',
      `Sub-categories of ${name} exceed its budget`,
      { issues, category: name, sum: fmt(sum), limit: fmt(limit), currency: first.currency },
    );
  }
  if (first?.code === 'parent_budget_missing') {
    const child = cats.find((c) => c.id === first.categoryId);
    const parent = cats.find((c) => c.id === child?.parentId);
    throw new ValidationError(
      'budget_parent_missing',
      `Set a budget for ${parent?.name ?? ''} before its sub-categories`,
      { issues, category: parent?.name ?? '', child: child?.name ?? '', currency: first.currency },
    );
  }
  if (issues.length > 0)
    throw new ValidationError('invalid_budget', 'Invalid budget items', { issues });

  const unknown = input.items.find((i) => !precisions.has(i.currency));
  if (unknown)
    throw new ValidationError('unknown_currency', `Unknown currency ${unknown.currency}`);

  const { active } = await accountScope(ctx, actor);
  const own = new Set(
    active
      .filter((a) => a.ownerType === owner.ownerType && a.ownerId === owner.ownerId)
      .map((a) => a.id),
  );
  const accountIds = input.accountIds ?? null;
  if (accountIds && accountIds.some((id) => !own.has(id))) {
    throw new ValidationError(
      'unknown_account',
      'Budget accounts must be accounts of the budget owner',
    );
  }

  const now = ctx.now();
  const existing = await load(ctx, owner);
  const sortedItems = [...input.items].sort((a, b) => itemKey(a).localeCompare(itemKey(b)));

  if (existing) {
    const unchanged =
      existing.budget.periodicity === input.periodicity &&
      JSON.stringify(existing.budget.accountIds) === JSON.stringify(accountIds) &&
      JSON.stringify(existing.items.map(itemKey)) === JSON.stringify(sortedItems.map(itemKey));
    if (resolveWrite(existing.budget, input.updatedAt, unchanged) === 'replay')
      return toDto(existing);
  }

  await ctx.db.transaction(async (tx) => {
    let budgetId = existing?.budget.id;
    if (budgetId) {
      await tx
        .update(budgets)
        .set({ periodicity: input.periodicity, accountIds, updatedAt: now })
        .where(eq(budgets.id, budgetId));
      await tx.delete(budgetItems).where(eq(budgetItems.budgetId, budgetId));
    } else {
      const [row] = await tx
        .insert(budgets)
        .values({
          ...owner,
          periodicity: input.periodicity,
          accountIds,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: budgets.id });
      budgetId = row!.id;
    }
    if (sortedItems.length > 0) {
      await tx.insert(budgetItems).values(sortedItems.map((i) => ({ ...i, budgetId: budgetId! })));
    }
  });
  return toDto((await load(ctx, owner))!);
}

export async function deleteBudget(
  ctx: ServiceContext,
  actor: Actor,
  owner: OwnerRef,
): Promise<void> {
  assertCan(actor, 'manage', owner);
  const found = await load(ctx, owner);
  if (!found) throw new NotFoundError('No budget defined');
  await ctx.db.delete(budgets).where(eq(budgets.id, found.budget.id));
}

export interface BudgetStatusResult {
  periodicity: Periodicity;
  today: LocalDate;
  periodStart: LocalDate;
  periodEnd: LocalDate;
  rows: BudgetRow[];
}

export async function getBudgetStatus(
  ctx: ServiceContext,
  actor: Actor,
  owner: OwnerRef,
  date?: LocalDate,
): Promise<BudgetStatusResult> {
  assertCan(actor, 'read', owner);
  const found = await load(ctx, owner);
  if (!found) throw new NotFoundError('No budget defined');
  const { timezone } = await getUserSettings(ctx.db, actor.userId);
  const today = date ?? localDateOf(ctx.now(), timezone);
  const { start, end } = budgetPeriod(found.budget.periodicity, today);

  const { active } = await accountScope(ctx, actor);
  const mine = active.filter((a) => a.ownerType === owner.ownerType && a.ownerId === owner.ownerId);
  const included = found.budget.accountIds
    ? mine.filter((a) => found.budget.accountIds!.includes(a.id))
    : mine;
  await ensureMaterialized(
    ctx,
    included.map((a) => a.id),
    timezone,
    end,
  );
  const txs = await loadFlowRecords(
    ctx,
    included.map((a) => a.id),
    { from: startOfLocalDay(start, timezone), to: endOfLocalDay(end, timezone) },
  );
  const cats = await ctx.db
    .select()
    .from(categories)
    .where(and(eq(categories.ownerType, owner.ownerType), eq(categories.ownerId, owner.ownerId)));
  const rows = budgetRows({
    items: found.items,
    categories: cats.map((c) => ({ id: c.id, parentId: c.parentId })),
    txs,
    periodicity: found.budget.periodicity,
    today,
    timeZone: timezone,
  });
  return { periodicity: found.budget.periodicity, today, periodStart: start, periodEnd: end, rows };
}
