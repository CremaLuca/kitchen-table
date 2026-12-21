import { and, eq, isNull, sql } from 'drizzle-orm';
import { assertCan, type Actor, type OwnerRef } from '../authz';
import { resolveWrite, sameValues } from '../concurrency';
import type { ServiceContext } from '../context';
import type { Db } from '../db';
import { categories, repetitions, transactions, type CategoryKind } from '../db/schema';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { readableCategories } from './visibility';

export type CategoryRow = typeof categories.$inferSelect;

export interface CategoryInput {
  kind: CategoryKind;
  name: string;
  parentId?: string | null | undefined;
  updatedAt?: string | undefined;
}

export async function listCategories(ctx: ServiceContext, actor: Actor): Promise<CategoryRow[]> {
  return ctx.db
    .select()
    .from(categories)
    .where(readableCategories(actor))
    .orderBy(
      categories.kind,
      sql`(${categories.systemKey} is not null)`,
      categories.sortOrder,
      categories.name,
      categories.id,
    );
}

function siblingsOf(owner: OwnerRef, kind: CategoryKind, parentId: string | null) {
  return and(
    eq(categories.ownerType, owner.ownerType),
    eq(categories.ownerId, owner.ownerId),
    eq(categories.kind, kind),
    parentId ? eq(categories.parentId, parentId) : isNull(categories.parentId),
    isNull(categories.systemKey),
  );
}

async function nextSortOrder(
  db: Db,
  owner: OwnerRef,
  kind: CategoryKind,
  parentId: string | null,
): Promise<number> {
  const [row] = await db
    .select({ max: sql<number | null>`max(${categories.sortOrder})` })
    .from(categories)
    .where(siblingsOf(owner, kind, parentId));
  return row?.max == null ? 0 : Number(row.max) + 1;
}

async function load(ctx: ServiceContext, id: string): Promise<CategoryRow | undefined> {
  const [row] = await ctx.db.select().from(categories).where(eq(categories.id, id));
  return row;
}

export async function upsertCategory(
  ctx: ServiceContext,
  actor: Actor,
  owner: OwnerRef,
  id: string,
  input: CategoryInput,
): Promise<CategoryRow> {
  const existing = await load(ctx, id);
  if (existing) {
    assertCan(actor, 'write', existing);
    if (existing.systemKey) throw new ForbiddenError('System categories cannot be changed');
    if (existing.kind !== input.kind) {
      throw new ValidationError('category_kind_immutable', 'A category cannot change kind');
    }
  } else {
    assertCan(actor, 'write', owner);
  }
  const effectiveOwner = existing ?? owner;

  const parentId = input.parentId ?? null;
  if (parentId) {
    if (parentId === id)
      throw new ValidationError('invalid_parent', 'A category cannot be its own parent');
    const parent = await load(ctx, parentId);
    if (
      !parent ||
      parent.ownerType !== effectiveOwner.ownerType ||
      parent.ownerId !== effectiveOwner.ownerId
    ) {
      throw new ValidationError('invalid_parent', 'Parent category not found');
    }
    if (parent.parentId)
      throw new ValidationError('invalid_parent', 'Only one level of sub-categories');
    if (parent.kind !== input.kind || parent.systemKey) {
      throw new ValidationError(
        'invalid_parent',
        'Parent must be a regular category of the same kind',
      );
    }
    const [child] = await ctx.db
      .select({ one: sql`1` })
      .from(categories)
      .where(eq(categories.parentId, id))
      .limit(1);
    if (child)
      throw new ValidationError(
        'invalid_parent',
        'A category with sub-categories cannot have a parent',
      );
  }

  const values = { name: input.name, parentId, kind: input.kind };
  const now = ctx.now();
  if (!existing) {
    const [row] = await ctx.db
      .insert(categories)
      .values({
        id,
        ownerType: owner.ownerType,
        ownerId: owner.ownerId,
        ...values,
        sortOrder: await nextSortOrder(ctx.db, owner, input.kind, parentId),
      })
      .returning();
    return row!;
  }
  if (resolveWrite(existing, input.updatedAt, sameValues(existing, values)) === 'replay')
    return existing;
  const reparented = existing.parentId !== parentId;
  const [row] = await ctx.db
    .update(categories)
    .set({
      name: input.name,
      parentId,
      updatedAt: now,
      ...(reparented
        ? { sortOrder: await nextSortOrder(ctx.db, existing, existing.kind, parentId) }
        : {}),
    })
    .where(eq(categories.id, id))
    .returning();
  return row!;
}

export interface ReorderInput {
  kind: CategoryKind;
  parentId?: string | null | undefined;
  ids: string[];
}

/** Sets the manual order of one sibling group; `ids` must list exactly that group. */
export async function reorderCategories(
  ctx: ServiceContext,
  actor: Actor,
  owner: OwnerRef,
  input: ReorderInput,
): Promise<void> {
  assertCan(actor, 'manage', owner);
  const parentId = input.parentId ?? null;
  if (parentId) {
    const parent = await load(ctx, parentId);
    if (
      !parent ||
      parent.ownerType !== owner.ownerType ||
      parent.ownerId !== owner.ownerId ||
      parent.kind !== input.kind
    ) {
      throw new ValidationError('invalid_parent', 'Parent category not found');
    }
  }
  const { ids } = input;
  if (new Set(ids).size !== ids.length) {
    throw new ValidationError('invalid_order', 'Duplicate categories in order');
  }
  await ctx.db.transaction(async (tx) => {
    const siblings = await tx
      .select({ id: categories.id, sortOrder: categories.sortOrder })
      .from(categories)
      .where(siblingsOf(owner, input.kind, parentId));
    const known = new Set(siblings.map((s) => s.id));
    if (known.size !== ids.length || !ids.every((id) => known.has(id))) {
      throw new ValidationError(
        'invalid_order',
        'The order must list exactly the sibling categories',
      );
    }
    const current = new Map(siblings.map((s) => [s.id, s.sortOrder]));
    const now = ctx.now();
    for (const [index, id] of ids.entries()) {
      if (current.get(id) === index) continue;
      await tx
        .update(categories)
        .set({ sortOrder: index, updatedAt: now })
        .where(eq(categories.id, id));
    }
  });
}

/** What keeps a category from being deleted: transactions and repeating series that use it. */
export async function categoryUsage(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
): Promise<{ transactionCount: number; seriesCount: number }> {
  const existing = await load(ctx, id);
  if (!existing) throw new NotFoundError();
  assertCan(actor, 'manage', existing);
  const [tx] = await ctx.db
    .select({ n: sql<number>`count(*)::int` })
    .from(transactions)
    .where(eq(transactions.categoryId, id));
  const [series] = await ctx.db
    .select({ n: sql<number>`count(*)::int` })
    .from(repetitions)
    .where(sql`${repetitions.template}->>'categoryId' = ${id}`);
  return { transactionCount: tx?.n ?? 0, seriesCount: series?.n ?? 0 };
}

export async function deleteCategory(ctx: ServiceContext, actor: Actor, id: string): Promise<void> {
  const existing = await load(ctx, id);
  if (!existing) throw new NotFoundError();
  assertCan(actor, 'manage', existing);
  if (existing.systemKey) throw new ForbiddenError('System categories cannot be deleted');
  const [child] = await ctx.db
    .select({ one: sql`1` })
    .from(categories)
    .where(eq(categories.parentId, id))
    .limit(1);
  if (child) throw new ConflictError('category_has_children', 'Delete its sub-categories first');
  const [used] = await ctx.db
    .select({ one: sql`1` })
    .from(transactions)
    .where(eq(transactions.categoryId, id))
    .limit(1);
  if (used)
    throw new ConflictError('category_in_use', 'A category with transactions cannot be deleted');
  const [inSeries] = await ctx.db
    .select({ one: sql`1` })
    .from(repetitions)
    .where(sql`${repetitions.template}->>'categoryId' = ${id}`)
    .limit(1);
  if (inSeries)
    throw new ConflictError(
      'category_in_use',
      'A category used by a repeating transaction cannot be deleted',
    );
  await ctx.db.delete(categories).where(and(eq(categories.id, id)));
}
