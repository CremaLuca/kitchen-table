import {
  endOfLocalDay,
  parseSearch,
  startOfLocalDay,
  type SearchTerm,
} from '@kitchen-table/domain';
import { and, desc, eq, getTableColumns, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Actor } from '../authz';
import { DEFAULT_LIMIT, MAX_LIMIT } from '../concurrency';
import type { ServiceContext } from '../context';
import { user } from '../db/auth-schema';
import {
  accounts,
  categories,
  currencies,
  groups,
  transactionTags,
  tags,
  transactions,
} from '../db/schema';
import { ValidationError } from '../errors';
import { ensureMaterialized, minDate } from './recurrence';
import { accountScope } from './reports';
import { getUserSettings } from './settings';
import { cursorPredicate, encodeCursor, hydrate, type Page } from './transactions';

const escapeLike = (v: string) => v.replace(/[\\%_]/g, '\\$&');
const contains = (v: string) => `%${escapeLike(v)}%`;

const dst = alias(accounts, 'dst');
const parentCategory = alias(categories, 'parent_category');

const tagMatches = (pattern: string) =>
  sql`exists (select 1 from ${transactionTags} tt inner join ${tags} tg on tg.id = tt.tag_id
    where tt.transaction_id = ${transactions.id} and tg.name ilike ${pattern})`;

function termToSql(term: SearchTerm, timezone: string): SQL {
  switch (term.kind) {
    case 'type':
      return inArray(transactions.type, term.values);
    case 'amount': {
      const major = sql`abs(${transactions.amount}) / power(10::numeric, ${currencies.precision})`;
      const parts: SQL[] = [];
      if (term.min)
        parts.push(
          sql`${major} ${sql.raw(term.min.inclusive ? '>=' : '>')} ${term.min.value}::numeric`,
        );
      if (term.max)
        parts.push(
          sql`${major} ${sql.raw(term.max.inclusive ? '<=' : '<')} ${term.max.value}::numeric`,
        );
      return and(...parts)!;
    }
    case 'date': {
      const parts: SQL[] = [];
      if (term.from) {
        parts.push(
          sql`${transactions.occurredAt} >= ${startOfLocalDay(term.from, timezone).toISOString()}::timestamptz`,
        );
      }
      if (term.to) {
        parts.push(
          sql`${transactions.occurredAt} < ${endOfLocalDay(term.to, timezone).toISOString()}::timestamptz`,
        );
      }
      return and(...parts)!;
    }
    case 'text': {
      const p = contains(term.value);
      switch (term.field) {
        case 'name':
          return ilike(transactions.name, p);
        case 'note':
          return ilike(transactions.notes, p);
        case 'tag':
          return tagMatches(p);
        case 'account':
          return or(ilike(accounts.name, p), ilike(dst.name, p))!;
        case 'owner':
          // Owner of the account: a group name, or the username/name of a user.
          return sql`((${accounts.ownerType} = 'group' and exists (select 1 from ${groups} g
            where g.id::text = ${accounts.ownerId} and g.name ilike ${p}))
            or (${accounts.ownerType} = 'user' and exists (select 1 from ${user} u
            where u.id = ${accounts.ownerId} and (u.username ilike ${p} or u.name ilike ${p}))))`;
        case 'category':
          return or(ilike(categories.name, p), ilike(parentCategory.name, p))!;
        case 'currency': {
          const code = term.value.trim().toUpperCase();
          return or(eq(transactions.currency, code), eq(transactions.destinationCurrency, code))!;
        }
        case 'any':
          return or(
            ilike(transactions.name, p),
            ilike(transactions.notes, p),
            ilike(accounts.name, p),
            ilike(dst.name, p),
            ilike(categories.name, p),
            ilike(parentCategory.name, p),
            ilike(transactions.currency, p),
            ilike(transactions.destinationCurrency, p),
            tagMatches(p),
          )!;
      }
    }
  }
}

/** Searches transactions of non-hidden accounts; the parsed query is translated to SQL filters. */
export async function searchTransactions(
  ctx: ServiceContext,
  actor: Actor,
  input: { q: string; limit?: number | undefined; cursor?: string | undefined },
): Promise<Page> {
  const query = parseSearch(input.q);
  if (query.errors.length > 0) {
    throw new ValidationError('invalid_query', 'Invalid search query', { errors: query.errors });
  }
  const { active } = await accountScope(ctx, actor);
  if (active.length === 0) return { items: [], nextCursor: null };
  const { timezone } = await getUserSettings(ctx.db, actor.userId);
  const limit = Math.min(input.limit ?? DEFAULT_LIMIT, MAX_LIMIT);
  const upper = query.terms.flatMap((t) => (t.kind === 'date' && t.to ? [t.to] : []));
  await ensureMaterialized(
    ctx,
    active.map((a) => a.id),
    timezone,
    upper.length > 0 ? upper.reduce((a, b) => minDate(a, b)) : undefined,
  );

  const rows = await ctx.db
    .select(getTableColumns(transactions))
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(dst, eq(dst.id, transactions.destinationAccountId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .leftJoin(parentCategory, eq(parentCategory.id, categories.parentId))
    .leftJoin(
      currencies,
      and(
        eq(currencies.ownerType, accounts.ownerType),
        eq(currencies.ownerId, accounts.ownerId),
        eq(currencies.code, transactions.currency),
      ),
    )
    .where(
      and(
        inArray(
          transactions.accountId,
          active.map((a) => a.id),
        ),
        ...query.terms.map((t) => termToSql(t, timezone)),
        eq(transactions.skipped, false),
        cursorPredicate(input.cursor),
      ),
    )
    .orderBy(desc(transactions.occurredAt), desc(transactions.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  return {
    items: await hydrate(ctx.db, page),
    nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]!) : null,
  };
}
