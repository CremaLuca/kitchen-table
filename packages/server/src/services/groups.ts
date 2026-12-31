import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { Actor } from '../authz';
import type { ServiceContext } from '../context';
import type { Db } from '../db';
import { user } from '../db/auth-schema';
import {
  accounts,
  budgets,
  categories,
  currencies,
  groups,
  invites,
  memberships,
  repetitions,
  tags,
  type GroupRole,
  type OwnerType,
} from '../db/schema';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors';
import { seedOwner } from './seed';
import { getUserSettings } from './settings';

export type AssignableRole = Exclude<GroupRole, 'admin'>;

export interface GroupDto {
  id: string;
  name: string;
  role: GroupRole;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface MemberDto {
  userId: string;
  username: string | null;
  name: string;
  role: GroupRole;
}

const toDto = (g: typeof groups.$inferSelect, role: GroupRole): GroupDto => ({
  id: g.id,
  name: g.name,
  role,
  createdBy: g.createdBy,
  createdAt: g.createdAt,
  updatedAt: g.updatedAt,
});

/** Members only: a group the actor does not belong to looks absent. */
function roleIn(actor: Actor, groupId: string): GroupRole {
  const m = actor.memberships.find((x) => x.groupId === groupId);
  if (!m) throw new NotFoundError();
  return m.role;
}

export function assertAdminOfGroup(actor: Actor, groupId: string): void {
  if (roleIn(actor, groupId) !== 'admin') throw new ForbiddenError('Group administrator only');
}

export async function listGroups(ctx: ServiceContext, actor: Actor): Promise<GroupDto[]> {
  const ids = actor.memberships.map((m) => m.groupId);
  if (ids.length === 0) return [];
  const rows = await ctx.db
    .select()
    .from(groups)
    .where(inArray(groups.id, ids))
    .orderBy(groups.name);
  return rows.map((g) => toDto(g, roleIn(actor, g.id)));
}

export async function getGroup(ctx: ServiceContext, actor: Actor, id: string): Promise<GroupDto> {
  const role = roleIn(actor, id);
  const [row] = await ctx.db.select().from(groups).where(eq(groups.id, id));
  if (!row) throw new NotFoundError();
  return toDto(row, role);
}

/** One transaction: the group, its admin membership and its seeded currencies and categories. */
export async function createGroup(
  ctx: ServiceContext,
  actor: Actor,
  input: { name: string },
): Promise<GroupDto> {
  const { language } = await getUserSettings(ctx.db, actor.userId);
  const now = ctx.now();
  const row = await ctx.db.transaction(async (tx) => {
    const [g] = await tx
      .insert(groups)
      .values({ name: input.name, createdBy: actor.userId, createdAt: now, updatedAt: now })
      .returning();
    await tx.insert(memberships).values({
      groupId: g!.id,
      userId: actor.userId,
      role: 'admin',
      createdAt: now,
      updatedAt: now,
    });
    await seedOwner(
      tx,
      { ownerType: 'group', ownerId: g!.id },
      language,
      ctx.config.defaultCurrencies,
    );
    return g!;
  });
  return toDto(row, 'admin');
}

export async function renameGroup(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
  input: { name: string },
): Promise<GroupDto> {
  assertAdminOfGroup(actor, id);
  const [row] = await ctx.db
    .update(groups)
    .set({ name: input.name, updatedAt: ctx.now() })
    .where(eq(groups.id, id))
    .returning();
  if (!row) throw new NotFoundError();
  return toDto(row, 'admin');
}

/** Polymorphic owner rows have no FK, so they go before their owner. Accounts cascade to transactions. */
export async function deleteOwnedData(
  tx: Db,
  owner: { ownerType: OwnerType; ownerId: string },
): Promise<void> {
  const ownedBy = (t: { ownerType: PgColumn; ownerId: PgColumn }) =>
    and(eq(t.ownerType, owner.ownerType), eq(t.ownerId, owner.ownerId));
  await tx.delete(repetitions).where(ownedBy(repetitions));
  await tx.delete(accounts).where(ownedBy(accounts));
  // Sub-categories go before their parents.
  await tx.delete(categories).where(and(ownedBy(categories), isNotNull(categories.parentId)));
  await tx.delete(categories).where(ownedBy(categories));
  await tx.delete(currencies).where(ownedBy(currencies));
  await tx.delete(budgets).where(ownedBy(budgets));
  await tx.delete(tags).where(ownedBy(tags));
}

/** Removes the group and everything it owns. */
export async function deleteGroup(ctx: ServiceContext, actor: Actor, id: string): Promise<void> {
  assertAdminOfGroup(actor, id);
  await ctx.db.transaction(async (tx) => {
    await deleteOwnedData(tx, { ownerType: 'group', ownerId: id });
    await tx.delete(invites).where(eq(invites.groupId, id));
    await tx.delete(groups).where(eq(groups.id, id));
  });
}

export async function listMembers(
  ctx: ServiceContext,
  actor: Actor,
  groupId: string,
): Promise<MemberDto[]> {
  roleIn(actor, groupId);
  const rows = await ctx.db
    .select({
      userId: memberships.userId,
      username: user.username,
      name: user.name,
      role: memberships.role,
    })
    .from(memberships)
    .innerJoin(user, eq(user.id, memberships.userId))
    .where(eq(memberships.groupId, groupId))
    .orderBy(memberships.createdAt);
  return rows;
}

/** Adds an existing user; used by group admins after a username/email lookup. */
export async function addMember(
  ctx: ServiceContext,
  actor: Actor,
  groupId: string,
  userId: string,
  role: AssignableRole,
): Promise<MemberDto[]> {
  assertAdminOfGroup(actor, groupId);
  const [u] = await ctx.db.select({ id: user.id }).from(user).where(eq(user.id, userId));
  if (!u) throw new NotFoundError('User not found');
  await joinGroup(ctx, groupId, userId, role);
  return listMembers(ctx, actor, groupId);
}

/** Idempotent for an existing member of the same role; never touches the administrator. */
export async function joinGroup(
  ctx: ServiceContext,
  groupId: string,
  userId: string,
  role: AssignableRole,
): Promise<void> {
  const now = ctx.now();
  const [existing] = await ctx.db
    .select()
    .from(memberships)
    .where(and(eq(memberships.groupId, groupId), eq(memberships.userId, userId)));
  if (existing?.role === 'admin') return;
  if (existing) {
    await ctx.db
      .update(memberships)
      .set({ role, updatedAt: now })
      .where(and(eq(memberships.groupId, groupId), eq(memberships.userId, userId)));
    return;
  }
  await ctx.db
    .insert(memberships)
    .values({ groupId, userId, role, createdAt: now, updatedAt: now });
}

export async function setMemberRole(
  ctx: ServiceContext,
  actor: Actor,
  groupId: string,
  userId: string,
  role: AssignableRole,
): Promise<MemberDto[]> {
  assertAdminOfGroup(actor, groupId);
  const updated = await ctx.db
    .update(memberships)
    .set({ role, updatedAt: ctx.now() })
    .where(
      and(
        eq(memberships.groupId, groupId),
        eq(memberships.userId, userId),
        ne(memberships.role, 'admin'),
      ),
    )
    .returning({ userId: memberships.userId });
  if (updated.length === 0) throw new NotFoundError('Member not found');
  return listMembers(ctx, actor, groupId);
}

export async function removeMember(
  ctx: ServiceContext,
  actor: Actor,
  groupId: string,
  userId: string,
): Promise<void> {
  assertAdminOfGroup(actor, groupId);
  if (userId === actor.userId) {
    throw new ConflictError('admin_cannot_leave', 'The administrator can only delete the group');
  }
  const removed = await ctx.db
    .delete(memberships)
    .where(and(eq(memberships.groupId, groupId), eq(memberships.userId, userId)))
    .returning({ userId: memberships.userId });
  if (removed.length === 0) throw new NotFoundError('Member not found');
}

export async function leaveGroup(
  ctx: ServiceContext,
  actor: Actor,
  groupId: string,
): Promise<void> {
  if (roleIn(actor, groupId) === 'admin') {
    throw new ConflictError('admin_cannot_leave', 'The administrator can only delete the group');
  }
  await ctx.db
    .delete(memberships)
    .where(and(eq(memberships.groupId, groupId), eq(memberships.userId, actor.userId)));
}
