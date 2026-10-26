import { eq, inArray, or } from 'drizzle-orm';
import { capabilitiesOf, type Actor, type Capabilities } from '../authz';
import type { ServiceContext } from '../context';
import { user } from '../db/auth-schema';
import { groups, type GroupRole, type OwnerType } from '../db/schema';
import { NotFoundError } from '../errors';

export interface OwnerDto {
  ownerType: OwnerType;
  ownerId: string;
  name: string;
  relation: 'self' | 'member' | 'shared';
  /** Group role; null for yourself and for incoming shares. */
  role: GroupRole | null;
  capabilities: Capabilities;
}

/** Everything whose data the actor can see: self, groups, and users who shared accounts. */
export async function listOwners(ctx: ServiceContext, actor: Actor): Promise<OwnerDto[]> {
  const groupIds = actor.memberships.map((m) => m.groupId);
  const sharerIds = actor.shares.map((s) => s.ownerUserId);
  const [me, groupRows, sharers] = await Promise.all([
    ctx.db.select({ name: user.name }).from(user).where(eq(user.id, actor.userId)),
    groupIds.length > 0
      ? ctx.db.select().from(groups).where(inArray(groups.id, groupIds)).orderBy(groups.name)
      : [],
    sharerIds.length > 0
      ? ctx.db
          .select({ id: user.id, name: user.name })
          .from(user)
          .where(inArray(user.id, sharerIds))
          .orderBy(user.name)
      : [],
  ]);
  const self = { ownerType: 'user' as const, ownerId: actor.userId };
  return [
    {
      ...self,
      name: me[0]?.name ?? '',
      relation: 'self',
      role: null,
      capabilities: capabilitiesOf(actor, self),
    },
    ...groupRows.map((g): OwnerDto => ({
      ownerType: 'group',
      ownerId: g.id,
      name: g.name,
      relation: 'member',
      role: actor.memberships.find((m) => m.groupId === g.id)?.role ?? null,
      capabilities: capabilitiesOf(actor, { ownerType: 'group', ownerId: g.id }),
    })),
    ...sharers.map((s): OwnerDto => ({
      ownerType: 'user',
      ownerId: s.id,
      name: s.name,
      relation: 'shared',
      role: null,
      capabilities: { write: false, manage: false },
    })),
  ];
}

export interface UserRef {
  id: string;
  username: string | null;
  name: string;
}

/** Exact username or email match only; never a search. */
export async function lookupUser(ctx: ServiceContext, query: string): Promise<UserRef> {
  const q = query.trim().toLowerCase();
  const [row] = await ctx.db
    .select({ id: user.id, username: user.username, name: user.name })
    .from(user)
    .where(or(eq(user.username, q), eq(user.email, q)));
  if (!row) throw new NotFoundError('User not found');
  return row;
}
