import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { Db } from './db';
import { memberships, shares, type GroupRole, type OwnerType } from './db/schema';
import { ForbiddenError, NotFoundError } from './errors';

export interface Actor {
  userId: string;
  isAdmin: boolean;
  /** Groups the user belongs to. */
  memberships: { groupId: string; role: GroupRole }[];
  /** Read-only grants other users gave to this user; accountIds null = all accounts. */
  shares: { ownerUserId: string; accountIds: string[] | null }[];
}

/** read = view, write = create/edit rows, manage = delete, change structure. */
export type Action = 'read' | 'write' | 'manage';

export interface OwnerRef {
  ownerType: OwnerType;
  ownerId: string;
}

export interface Resource extends OwnerRef {
  /** Narrows share grants (which can be limited to some accounts). */
  accountId?: string;
}

export async function loadActor(db: Db, userId: string, isAdmin: boolean): Promise<Actor> {
  const [m, s] = await Promise.all([
    db.select().from(memberships).where(eq(memberships.userId, userId)),
    db.select().from(shares).where(eq(shares.sharedWithUserId, userId)),
  ]);
  return {
    userId,
    isAdmin,
    memberships: m.map((r) => ({ groupId: r.groupId, role: r.role })),
    shares: s.map((r) => ({ ownerUserId: r.ownerUserId, accountIds: r.accountIds })),
  };
}

const ROLE_ACTIONS: Record<GroupRole, readonly Action[]> = {
  viewer: ['read'],
  editor: ['read', 'write'],
  admin: ['read', 'write', 'manage'],
};

/** The single authorization decision. The app admin gets no extra access to other users' data. */
export function can(actor: Actor, action: Action, resource: Resource): boolean {
  if (resource.ownerType === 'user') {
    if (resource.ownerId === actor.userId) return true;
    if (action !== 'read') return false;
    return actor.shares.some(
      (s) =>
        s.ownerUserId === resource.ownerId &&
        (s.accountIds === null ||
          (resource.accountId !== undefined && s.accountIds.includes(resource.accountId))),
    );
  }
  const membership = actor.memberships.find((m) => m.groupId === resource.ownerId);
  return membership ? ROLE_ACTIONS[membership.role].includes(action) : false;
}

/** Unreadable resources look absent; readable but not permitted ones are forbidden. */
export function assertCan(actor: Actor, action: Action, resource: Resource): void {
  if (can(actor, action, resource)) return;
  if (!can(actor, 'read', resource)) throw new NotFoundError();
  throw new ForbiddenError();
}

export function assertAdmin(actor: Actor): void {
  if (!actor.isAdmin) throw new ForbiddenError('Administrator only');
}

/** Owners whose rows the actor may access for the action. Shares are account-scoped, so excluded here. */
export function visibleOwners(actor: Actor, action: Action = 'read'): OwnerRef[] {
  const out: OwnerRef[] = [{ ownerType: 'user', ownerId: actor.userId }];
  for (const m of actor.memberships) {
    if (ROLE_ACTIONS[m.role].includes(action)) out.push({ ownerType: 'group', ownerId: m.groupId });
  }
  if (action === 'read') {
    for (const s of actor.shares) out.push({ ownerType: 'user', ownerId: s.ownerUserId });
  }
  return out;
}

/** SQL predicate equivalent of `can(actor, action, ...)` for list queries over owned tables. */
export function ownerPredicate(
  cols: { ownerType: PgColumn; ownerId: PgColumn },
  actor: Actor,
  action: Action = 'read',
): SQL {
  const clauses: SQL[] = [];
  const userIds = [actor.userId];
  const groupIds: string[] = [];
  for (const m of actor.memberships) {
    if (ROLE_ACTIONS[m.role].includes(action)) groupIds.push(m.groupId);
  }
  if (action === 'read') for (const s of actor.shares) userIds.push(s.ownerUserId);
  clauses.push(and(eq(cols.ownerType, 'user'), inArray(cols.ownerId, userIds))!);
  if (groupIds.length > 0)
    clauses.push(and(eq(cols.ownerType, 'group'), inArray(cols.ownerId, groupIds))!);
  return or(...clauses) ?? sql`false`;
}
