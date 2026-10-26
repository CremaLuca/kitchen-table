import { ACCOUNT_TYPE_KEYS, localDateOf } from '@kitchen-table/domain';
import { and, desc, eq, ilike, inArray, isNotNull, sql } from 'drizzle-orm';
import { ownerPredicate, type Actor } from '../authz';
import type { ServiceContext } from '../context';
import { tags, transactions } from '../db/schema';
import { listAccounts } from './accounts';
import { ensureMaterialized } from './recurrence';
import { getUserSettings } from './settings';

export type SuggestionKind = 'name' | 'tag' | 'accountType';

export const DEFAULT_ACCOUNT_TYPES = [
  'Cash',
  'Checking account',
  'Savings',
  'Investments',
  'Benefits',
  'Lending',
] as const;

const LIMIT = 20;

const prefix = (q: string) => `${q.replace(/[\\%_]/g, '\\$&')}%`;

/** Distinct values from data the actor can read, most used first. */
export async function suggest(
  ctx: ServiceContext,
  actor: Actor,
  kind: SuggestionKind,
  q = '',
): Promise<string[]> {
  const needle = q.trim();
  switch (kind) {
    case 'name': {
      const ids = (await listAccounts(ctx, actor)).map((a) => a.id);
      if (ids.length === 0) return [];
      const { timezone } = await getUserSettings(ctx.db, actor.userId);
      await ensureMaterialized(ctx, ids, timezone, localDateOf(ctx.now(), timezone));
      const rows = await ctx.db
        .select({ value: transactions.name })
        .from(transactions)
        .where(
          and(
            inArray(transactions.accountId, ids),
            eq(transactions.skipped, false),
            isNotNull(transactions.name),
            needle ? ilike(transactions.name, prefix(needle)) : undefined,
          ),
        )
        .groupBy(transactions.name)
        .orderBy(desc(sql`count(*)`), transactions.name)
        .limit(LIMIT);
      return rows.map((r) => r.value!);
    }
    case 'tag': {
      // Shares are account-scoped, so only owners the actor can write for are safe to list.
      const rows = await ctx.db
        .select({ value: tags.name })
        .from(tags)
        .where(
          and(
            ownerPredicate(tags, actor, 'write'),
            needle ? ilike(tags.name, prefix(needle)) : undefined,
          ),
        )
        .orderBy(tags.name)
        .limit(LIMIT);
      return rows.map((r) => r.value);
    }
    case 'accountType': {
      const used = (await listAccounts(ctx, actor)).map((a) => a.type).sort();
      const lower = needle.toLowerCase();
      const seen = new Set<string>();
      const out: string[] = [];
      for (const v of [...used, ...ACCOUNT_TYPE_KEYS]) {
        const key = v.toLowerCase();
        if (seen.has(key) || !key.startsWith(lower)) continue;
        seen.add(key);
        out.push(v);
      }
      return out.slice(0, LIMIT);
    }
  }
}
