import { inArray, sql, type SQL } from 'drizzle-orm';
import { ownerPredicate, type Actor } from '../authz';
import { accounts, categories, currencies, repetitions, transactions } from '../db/schema';

const uuids = (ids: string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

/** Accounts: own, groups, full shares, and the listed accounts of limited shares. */
export const readableAccounts = (actor: Actor): SQL =>
  ownerPredicate(accounts, actor, 'read', ({ accountIds }) => inArray(accounts.id, accountIds));

/**
 * Categories: like accounts, but a limited share only exposes categories its accounts use
 * (plus their parents and the system ones), never the owner's whole list.
 */
export const readableCategories = (actor: Actor): SQL =>
  ownerPredicate(categories, actor, 'read', ({ accountIds }) => {
    const ids = uuids(accountIds);
    const used = sql`(
      select t.category_id from ${transactions} t
        where t.category_id is not null
          and (t.account_id in (${ids}) or t.destination_account_id in (${ids}))
      union
      select (r.template->>'categoryId')::uuid from ${repetitions} r
        where r.template->>'categoryId' is not null and r.account_id in (${ids})
    )`;
    return sql`(
      ${categories.systemKey} is not null
      or ${categories.id} in ${used}
      or ${categories.id} in (select c2.parent_id from ${categories} c2 where c2.id in ${used} and c2.parent_id is not null)
    )`;
  });

/** Currencies: like accounts, but a limited share only exposes currencies its accounts use. */
export const readableCurrencies = (actor: Actor): SQL =>
  ownerPredicate(currencies, actor, 'read', ({ accountIds }) => {
    const ids = uuids(accountIds);
    return sql`${currencies.code} in (
      select a.default_currency from ${accounts} a where a.id in (${ids})
      union select t.currency from ${transactions} t where t.account_id in (${ids}) or t.destination_account_id in (${ids})
      union select t.destination_currency from ${transactions} t
        where t.destination_currency is not null and t.account_id in (${ids})
      union select r.template->>'currency' from ${repetitions} r where r.account_id in (${ids})
      union select r.template->>'destinationCurrency' from ${repetitions} r
        where r.template->>'destinationCurrency' is not null and r.account_id in (${ids})
    )`;
  });
