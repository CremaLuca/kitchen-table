import { and, eq, inArray } from 'drizzle-orm';
import type { Actor } from '../authz';
import type { ServiceContext } from '../context';
import { user } from '../db/auth-schema';
import { accounts, shares } from '../db/schema';
import { NotFoundError, ValidationError } from '../errors';

export interface ShareDto {
  userId: string;
  username: string | null;
  name: string;
  /** null = every account you own, including future ones. */
  accountIds: string[] | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Shares you gave to other users. Incoming ones show up in `listOwners`. */
export async function listShares(ctx: ServiceContext, actor: Actor): Promise<ShareDto[]> {
  const rows = await ctx.db
    .select({
      userId: user.id,
      username: user.username,
      name: user.name,
      accountIds: shares.accountIds,
      createdAt: shares.createdAt,
      updatedAt: shares.updatedAt,
    })
    .from(shares)
    .innerJoin(user, eq(user.id, shares.sharedWithUserId))
    .where(eq(shares.ownerUserId, actor.userId))
    .orderBy(user.name);
  return rows;
}

/** Creates or replaces your read-only share with one user. */
export async function putShare(
  ctx: ServiceContext,
  actor: Actor,
  recipientId: string,
  input: { accountIds: string[] | null },
): Promise<ShareDto> {
  if (recipientId === actor.userId) {
    throw new ValidationError('invalid_share', 'You cannot share with yourself');
  }
  const [recipient] = await ctx.db.select({ id: user.id }).from(user).where(eq(user.id, recipientId));
  if (!recipient) throw new NotFoundError('User not found');

  const accountIds = input.accountIds === null ? null : [...new Set(input.accountIds)];
  if (accountIds !== null) {
    if (accountIds.length === 0) {
      throw new ValidationError('invalid_share', 'Pick at least one account, or share all');
    }
    const owned = await ctx.db
      .select({ id: accounts.id })
      .from(accounts)
      .where(
        and(
          inArray(accounts.id, accountIds),
          eq(accounts.ownerType, 'user'),
          eq(accounts.ownerId, actor.userId),
        ),
      );
    if (owned.length !== accountIds.length) {
      throw new ValidationError('invalid_share', 'You can only share your own personal accounts');
    }
  }

  const now = ctx.now();
  await ctx.db
    .insert(shares)
    .values({
      ownerUserId: actor.userId,
      sharedWithUserId: recipientId,
      accountIds,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [shares.ownerUserId, shares.sharedWithUserId],
      set: { accountIds, updatedAt: now },
    });
  const created = (await listShares(ctx, actor)).find((s) => s.userId === recipientId);
  return created!;
}

/** Access ends on the recipient's next request; nothing was copied. */
export async function deleteShare(
  ctx: ServiceContext,
  actor: Actor,
  recipientId: string,
): Promise<void> {
  const removed = await ctx.db
    .delete(shares)
    .where(and(eq(shares.ownerUserId, actor.userId), eq(shares.sharedWithUserId, recipientId)))
    .returning({ id: shares.id });
  if (removed.length === 0) throw new NotFoundError();
}
