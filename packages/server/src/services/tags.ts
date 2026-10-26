import { and, eq, inArray } from 'drizzle-orm';
import type { OwnerRef } from '../authz';
import type { Db } from '../db';
import { tags, transactionTags } from '../db/schema';

/** Replaces the tags of every listed transaction with `names`, creating missing tags for the owner. */
export async function setTags(
  tx: Db,
  owner: OwnerRef,
  transactionIds: string[],
  names: string[],
  now: Date,
  replace = true,
): Promise<void> {
  if (transactionIds.length === 0) return;
  if (replace) {
    await tx.delete(transactionTags).where(inArray(transactionTags.transactionId, transactionIds));
  }
  if (names.length === 0) return;
  await tx
    .insert(tags)
    .values(
      names.map((name) => ({
        ownerType: owner.ownerType,
        ownerId: owner.ownerId,
        name,
        updatedAt: now,
      })),
    )
    .onConflictDoNothing();
  const rows = await tx
    .select({ id: tags.id })
    .from(tags)
    .where(
      and(
        eq(tags.ownerType, owner.ownerType),
        eq(tags.ownerId, owner.ownerId),
        inArray(tags.name, names),
      ),
    );
  const values = transactionIds.flatMap((transactionId) =>
    rows.map((t) => ({ transactionId, tagId: t.id })),
  );
  for (let i = 0; i < values.length; i += 5000) {
    await tx
      .insert(transactionTags)
      .values(values.slice(i, i + 5000))
      .onConflictDoNothing();
  }
}
