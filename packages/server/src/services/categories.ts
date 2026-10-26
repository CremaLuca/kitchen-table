import { and, eq, sql } from 'drizzle-orm';
import { assertCan, type Actor, type OwnerRef } from '../authz';
import { resolveWrite, sameValues } from '../concurrency';
import type { ServiceContext } from '../context';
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
    .orderBy(categories.kind, categories.name);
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
      .values({ id, ownerType: owner.ownerType, ownerId: owner.ownerId, ...values })
      .returning();
    return row!;
  }
  if (resolveWrite(existing, input.updatedAt, sameValues(existing, values)) === 'replay')
    return existing;
  const [row] = await ctx.db
    .update(categories)
    .set({ name: input.name, parentId, updatedAt: now })
    .where(eq(categories.id, id))
    .returning();
  return row!;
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
