import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { Db } from './db';
import { memberships, OWNER_TYPES, shares, type GroupRole, type OwnerType } from './db/schema';
import { ForbiddenError, NotFoundError, ValidationError } from './errors';

export interface Actor {
  userId: string;
  isAdmin: boolean;
  /** Groups the user belongs to. */
  memberships: { groupId: string; role: GroupRole }[];
  /** Read-only grants other users gave to this user; accountIds null = all accounts. */
  shares: { ownerUserId: string; accountIds: string[] | null }[];
  /** Set by `narrowActor` for read views: the actor's own data is left out. */
  hideSelf?: boolean;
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
    if (resource.ownerId === actor.userId) return !actor.hideSelf;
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

export interface Capabilities {
  write: boolean;
  manage: boolean;
}

export const capabilitiesOf = (actor: Actor, resource: Resource): Capabilities => ({
  write: can(actor, 'write', resource),
  manage: can(actor, 'manage', resource),
});

/** The owner the request targets: explicit when given, else the actor's own. */
export function resolveOwner(
  actor: Actor,
  ref?: { ownerType?: OwnerType | undefined; ownerId?: string | undefined },
): OwnerRef {
  if (!ref?.ownerType && !ref?.ownerId) return { ownerType: 'user', ownerId: actor.userId };
  if (!ref.ownerType || !ref.ownerId) {
    throw new ValidationError('invalid_owner', 'ownerType and ownerId go together');
  }
  return { ownerType: ref.ownerType, ownerId: ref.ownerId };
}

/**
 * Owners whose whole data set the actor may access for the action.
 * Limited shares (some accounts only) are excluded: they never expose an owner as a whole.
 */
export function visibleOwners(actor: Actor, action: Action = 'read'): OwnerRef[] {
  const out: OwnerRef[] = actor.hideSelf ? [] : [{ ownerType: 'user', ownerId: actor.userId }];
  for (const m of actor.memberships) {
    if (ROLE_ACTIONS[m.role].includes(action)) out.push({ ownerType: 'group', ownerId: m.groupId });
  }
  if (action === 'read') {
    for (const s of actor.shares) {
      if (s.accountIds === null) out.push({ ownerType: 'user', ownerId: s.ownerUserId });
    }
  }
  return out;
}

export interface LimitedShare {
  ownerUserId: string;
  accountIds: string[];
}

/**
 * SQL predicate equivalent of `can(actor, action, ...)` for list queries over owned tables.
 * Rows of an owner who shared only some accounts are visible only when `limited` says so.
 */
export function ownerPredicate(
  cols: { ownerType: PgColumn; ownerId: PgColumn },
  actor: Actor,
  action: Action = 'read',
  limited?: (share: LimitedShare) => SQL,
): SQL {
  const clauses: SQL[] = [];
  const userIds = actor.hideSelf ? [] : [actor.userId];
  const groupIds: string[] = [];
  for (const m of actor.memberships) {
    if (ROLE_ACTIONS[m.role].includes(action)) groupIds.push(m.groupId);
  }
  if (action === 'read') {
    for (const s of actor.shares) {
      if (s.accountIds === null) userIds.push(s.ownerUserId);
      else if (limited && s.accountIds.length > 0) {
        clauses.push(
          and(
            eq(cols.ownerType, 'user'),
            eq(cols.ownerId, s.ownerUserId),
            limited({ ownerUserId: s.ownerUserId, accountIds: s.accountIds }),
          )!,
        );
      }
    }
  }
  if (userIds.length > 0)
    clauses.push(and(eq(cols.ownerType, 'user'), inArray(cols.ownerId, userIds))!);
  if (groupIds.length > 0)
    clauses.push(and(eq(cols.ownerType, 'group'), inArray(cols.ownerId, groupIds))!);
  return or(...clauses) ?? sql`false`;
}

/** Owners a request wants to see; omitted = everything readable, empty = yourself only. */
export type OwnerFilter = OwnerRef[];

export function parseOwnerFilter(raw: string | undefined): OwnerFilter | undefined {
  if (raw === undefined) return undefined;
  return raw
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .map((token) => {
      const i = token.indexOf(':');
      const ownerType = token.slice(0, i) as OwnerType;
      const ownerId = token.slice(i + 1);
      if (i < 0 || !OWNER_TYPES.includes(ownerType) || !ownerId) {
        throw new ValidationError('invalid_owner_filter', `Invalid owner "${token}"`);
      }
      return { ownerType, ownerId };
    });
}

/**
 * A view of the actor limited to the wanted owners, for read queries only.
 * It can only remove access, never add it, so a revoked share or membership stays gone.
 */
export function narrowActor(actor: Actor, filter: OwnerFilter | undefined): Actor {
  if (!filter) return actor;
  const wanted: OwnerFilter =
    filter.length === 0 ? [{ ownerType: 'user', ownerId: actor.userId }] : filter;
  const has = (ownerType: OwnerType, ownerId: string) =>
    wanted.some((w) => w.ownerType === ownerType && w.ownerId === ownerId);
  return {
    ...actor,
    hideSelf: !has('user', actor.userId),
    memberships: actor.memberships.filter((m) => has('group', m.groupId)),
    shares: actor.shares.filter((s) => has('user', s.ownerUserId)),
  };
}
