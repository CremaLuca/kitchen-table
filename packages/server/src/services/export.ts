import { formatAmount } from '@kitchen-table/domain';
import { inArray } from 'drizzle-orm';
import type { Actor } from '../authz';
import type { ServiceContext } from '../context';
import { categories } from '../db/schema';
import { listAccounts } from './accounts';
import { precisionsFor } from './currencies';
import { listOwners } from './owners';
import { listTransactions } from './transactions';

const HEADER = [
  'datetime',
  'type',
  'name',
  'notes',
  'tags',
  'category',
  'subcategory',
  'source_account',
  'destination_account',
  'source_currency',
  'source_amount',
  'destination_currency',
  'destination_amount',
  'fee',
  'owner',
] as const;

// Spreadsheet apps run cells starting with these characters as formulas.
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: string, isText: boolean): string {
  let v = value;
  if (isText && FORMULA_START.test(v)) v = `'${v}`;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * One flat table. Source account: expenses and transfers; destination account: earnings and
 * transfers. A conversion is a transfer inside one account between two currencies.
 * A balance adjustment has its signed amount in the source columns.
 * The last column names the owner of the account.
 * Yields the CSV in chunks (header first, then one chunk per page) so large exports stream.
 */
export async function* exportCsv(
  ctx: ServiceContext,
  actor: Actor,
  range: { from?: string | undefined; to?: string | undefined },
): AsyncGenerator<string, void> {
  const visible = await listAccounts(ctx, actor);
  const accountName = new Map(visible.map((a) => [a.id, a.name]));
  const precisionByOwner = new Map<string, Map<string, number>>();
  const ownerOf = new Map(visible.map((a) => [a.id, `${a.ownerType}:${a.ownerId}`]));
  const ownerName = new Map(
    (await listOwners(ctx, actor)).map((o) => [`${o.ownerType}:${o.ownerId}`, o.name]),
  );
  for (const a of visible) {
    const key = `${a.ownerType}:${a.ownerId}`;
    if (!precisionByOwner.has(key)) precisionByOwner.set(key, await precisionsFor(ctx.db, a));
  }
  const cats = new Map(
    (
      await ctx.db
        .select()
        .from(categories)
        .where(inArray(categories.ownerId, [...new Set(visible.map((a) => a.ownerId))]))
    ).map((c) => [c.id, c]),
  );

  yield `${HEADER.join(',')}\r\n`;
  let cursor: string | undefined;
  do {
    const page = await listTransactions(ctx, actor, { ...range, limit: 200, cursor });
    const lines: string[] = [];
    for (const { row: r, tags } of page.items) {
      const prec =
        precisionByOwner.get(ownerOf.get(r.accountId) ?? '') ?? new Map<string, number>();
      const fmt = (amount: bigint, currency: string) =>
        formatAmount(amount, prec.get(currency) ?? 2);
      const cat = r.categoryId ? cats.get(r.categoryId) : undefined;
      const parent = cat?.parentId ? cats.get(cat.parentId) : undefined;
      const account = accountName.get(r.accountId) ?? '';
      const other = r.destinationAccountId ? (accountName.get(r.destinationAccountId) ?? '') : '';

      let type: string = r.type;
      let source = '';
      let destination = '';
      let sCur = '';
      let sAmt = '';
      let dCur = '';
      let dAmt = '';
      let fee = '';
      switch (r.type) {
        case 'expense':
          [source, sCur, sAmt] = [account, r.currency, fmt(r.amount, r.currency)];
          break;
        case 'earning':
          [destination, dCur, dAmt] = [account, r.currency, fmt(r.amount, r.currency)];
          break;
        case 'transfer':
          [source, destination] = [account, other];
          [sCur, sAmt, dCur, dAmt] = [
            r.currency,
            fmt(r.amount, r.currency),
            r.currency,
            fmt(r.amount, r.currency),
          ];
          fee = fmt(r.fee ?? 0n, r.currency);
          break;
        case 'conversion': {
          type = 'transfer';
          [source, destination] = [account, account];
          const dc = r.destinationCurrency ?? '';
          [sCur, sAmt, dCur, dAmt] = [
            r.currency,
            fmt(r.amount, r.currency),
            dc,
            fmt(r.destinationAmount ?? 0n, dc),
          ];
          break;
        }
        case 'adjustment':
          [source, sCur, sAmt] = [account, r.currency, fmt(r.amount, r.currency)];
          break;
      }
      const cells: [string, boolean][] = [
        [r.occurredAt.toISOString(), false],
        [type, false],
        [r.name ?? '', true],
        [r.notes ?? '', true],
        [tags.join(';'), true],
        [(parent ?? cat)?.name ?? '', true],
        [parent ? (cat?.name ?? '') : '', true],
        [source, true],
        [destination, true],
        [sCur, false],
        [sAmt, false],
        [dCur, false],
        [dAmt, false],
        [fee, false],
        [ownerName.get(ownerOf.get(r.accountId) ?? '') ?? '', true],
      ];
      lines.push(cells.map(([v, text]) => csvCell(v, text)).join(','));
    }
    if (lines.length > 0) yield `${lines.join('\r\n')}\r\n`;
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
}
