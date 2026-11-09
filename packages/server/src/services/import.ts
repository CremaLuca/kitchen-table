import {
  DomainError,
  MAX_PRECISION,
  parseAmount,
  parseDecimal,
  readImportCsv,
  type ImportRow,
} from '@kitchen-table/domain';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { assertCan, type Actor, type OwnerRef } from '../authz';
import type { AppDeps } from '../context';
import { accounts, categories, tags, transactions, type CategoryKind } from '../db/schema';
import { toAppError, ValidationError } from '../errors';
import { upsertAccount } from './accounts';
import { upsertCategory } from './categories';
import { precisionsFor, upsertCurrency } from './currencies';
import { notifyImported } from './notifications';
import { listOwners, type OwnerDto } from './owners';
import { getUserSettings } from './settings';
import { upsertTransaction, type TransactionDto, type TransactionInput } from './transactions';

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 10_000;

export interface ImportOptions {
  /** Owner of rows whose `owner` cell is empty. */
  owner: OwnerRef;
  duplicates: 'skip' | 'import';
  /** Run everything, report, and leave nothing behind. */
  dryRun: boolean;
}

export interface CreatedEntity {
  owner: string;
  name: string;
}

export interface ImportReport {
  dryRun: boolean;
  created: number;
  skipped: number;
  failed: { row: number; code: string; message: string }[];
  entities: {
    accounts: CreatedEntity[];
    categories: CreatedEntity[];
    currencies: CreatedEntity[];
    tags: CreatedEntity[];
  };
}

type Entities = ImportReport['entities'];

const emptyEntities = (): Entities => ({ accounts: [], categories: [], currencies: [], tags: [] });

const key = (o: OwnerRef) => `${o.ownerType}:${o.ownerId}`;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

class DuplicateRow extends Error {}
class DryRunEnd extends Error {}

const ISO_CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

/** Precision of a code in the ISO 4217 table, if it is in it. */
function isoPrecision(code: string): number | undefined {
  if (!ISO_CURRENCIES.has(code)) return undefined;
  return new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions()
    .maximumFractionDigits;
}

function isoName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'currency' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The most decimals each currency code is written with in the file. */
function scalesByCurrency(rows: ImportRow[]): Map<string, number> {
  const out = new Map<string, number>();
  const see = (code: string, amount: string) => {
    if (!code || !amount) return;
    out.set(code, Math.max(out.get(code) ?? 0, parseDecimal(amount).scale));
  };
  for (const r of rows) {
    see(r.currency, r.amount);
    see(r.currency, r.fee);
    see(r.destinationCurrency, r.destinationAmount);
  }
  return out;
}

/**
 * Imports a file produced by the CSV export, row by row. A row that fails is reported and rolled
 * back; the others stay. A dry run does the same work inside a transaction that is never committed.
 */
export async function importTransactions(
  deps: AppDeps,
  actor: Actor,
  csv: string,
  options: ImportOptions,
): Promise<ImportReport> {
  if (Buffer.byteLength(csv) > MAX_IMPORT_BYTES) {
    throw new ValidationError(
      'import_too_large',
      `The file is over ${MAX_IMPORT_BYTES / 2 ** 20} MB`,
    );
  }
  assertCan(actor, 'write', options.owner);
  const { timezone } = await getUserSettings(deps.db, actor.userId);
  const parsed = readImportCsv(csv, timezone);
  if (parsed.length > MAX_IMPORT_ROWS) {
    throw new ValidationError(
      'import_too_many_rows',
      `The file has more than ${MAX_IMPORT_ROWS} rows`,
    );
  }
  const owners = await listOwners(deps, actor);
  const scales = scalesByCurrency(parsed.flatMap((p) => (p.result.ok ? [p.result.row] : [])));
  const created: TransactionDto['row'][] = [];

  const run = async (ctx: AppDeps): Promise<ImportReport> => {
    const report: ImportReport = {
      dryRun: options.dryRun,
      created: 0,
      skipped: 0,
      failed: [],
      entities: emptyEntities(),
    };
    for (const { row, result } of parsed) {
      if (!result.ok) {
        report.failed.push({ row, code: result.code, message: result.message });
        continue;
      }
      const staged = emptyEntities();
      try {
        const dto = await ctx.db.transaction((tx) =>
          importRow({ ...ctx, db: tx }, actor, result.row, { options, owners, scales, staged }),
        );
        created.push(dto.row);
        report.created += 1;
        for (const k of Object.keys(staged) as (keyof Entities)[])
          report.entities[k].push(...staged[k]);
      } catch (err) {
        if (err instanceof DuplicateRow) {
          report.skipped += 1;
          continue;
        }
        const app = toAppError(err);
        if (app.status === 500) deps.logger.error({ err, row }, 'import row failed');
        report.failed.push({ row, code: app.code, message: app.message });
      }
    }
    return report;
  };

  if (!options.dryRun) {
    const report = await run(deps);
    await notifyImported(deps, actor, { rows: created });
    return report;
  }
  let report: ImportReport | undefined;
  try {
    await deps.db.transaction(async (tx) => {
      report = await run({ ...deps, db: tx });
      throw new DryRunEnd();
    });
  } catch (err) {
    if (!(err instanceof DryRunEnd)) throw err;
  }
  return report!;
}

interface RowContext {
  options: ImportOptions;
  owners: OwnerDto[];
  scales: Map<string, number>;
  staged: Entities;
}

function ownerFor(row: ImportRow, rc: RowContext): { ref: OwnerRef; name: string } {
  if (!row.owner) {
    const own = rc.owners.find((o) => key(o) === key(rc.options.owner));
    return { ref: rc.options.owner, name: own?.name ?? '' };
  }
  const named = rc.owners.filter((o) => same(o.name, row.owner));
  if (named.length === 0)
    throw new ValidationError('unknown_owner', `Unknown owner "${row.owner}"`);
  const writable = named.filter((o) => o.capabilities.write);
  if (writable.length === 0) {
    throw new ValidationError('owner_not_writable', `You cannot add data to "${row.owner}"`);
  }
  if (writable.length > 1) {
    throw new ValidationError('ambiguous_owner', `Several owners are named "${row.owner}"`);
  }
  return { ref: writable[0]!, name: writable[0]!.name };
}

async function ensureCurrency(
  ctx: AppDeps,
  actor: Actor,
  owner: { ref: OwnerRef; name: string },
  code: string,
  precisions: Map<string, number>,
  rc: RowContext,
): Promise<void> {
  if (precisions.has(code)) return;
  const precision = isoPrecision(code) ?? rc.scales.get(code) ?? 2;
  if (precision > MAX_PRECISION) {
    throw new ValidationError('too_many_decimals', `${code} amounts have too many decimals`);
  }
  await upsertCurrency(ctx, actor, owner.ref, code, {
    name: ISO_CURRENCIES.has(code) ? isoName(code) : code,
    precision,
  });
  precisions.set(code, precision);
  rc.staged.currencies.push({ owner: owner.name, name: code });
}

async function accountFor(
  ctx: AppDeps,
  actor: Actor,
  owner: { ref: OwnerRef; name: string },
  name: string,
  currency: string,
  rc: RowContext,
): Promise<string> {
  const found = await ctx.db
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      and(
        eq(accounts.ownerType, owner.ref.ownerType),
        eq(accounts.ownerId, owner.ref.ownerId),
        sql`lower(${accounts.name}) = lower(${name})`,
      ),
    );
  if (found.length > 1) {
    throw new ValidationError('ambiguous_account', `Several accounts are named "${name}"`);
  }
  if (found[0]) return found[0].id;
  const row = await upsertAccount(ctx, actor, owner.ref, crypto.randomUUID(), {
    name,
    type: 'cash',
    defaultCurrency: currency,
  });
  rc.staged.accounts.push({ owner: owner.name, name });
  return row.id;
}

async function categoryFor(
  ctx: AppDeps,
  actor: Actor,
  owner: { ref: OwnerRef; name: string },
  kind: CategoryKind,
  row: ImportRow,
  rc: RowContext,
): Promise<string | null> {
  if (!row.category) return null;
  const find = async (name: string, parentId: string | null) => {
    const found = await ctx.db
      .select({ id: categories.id, systemKey: categories.systemKey })
      .from(categories)
      .where(
        and(
          eq(categories.ownerType, owner.ref.ownerType),
          eq(categories.ownerId, owner.ref.ownerId),
          eq(categories.kind, kind),
          parentId ? eq(categories.parentId, parentId) : isNull(categories.parentId),
          sql`lower(${categories.name}) = lower(${name})`,
        ),
      );
    if (found.some((c) => c.systemKey)) {
      throw new ValidationError('system_category', `"${name}" is a system category`);
    }
    if (found.length > 1) {
      throw new ValidationError('ambiguous_category', `Several categories are named "${name}"`);
    }
    return found[0]?.id ?? null;
  };
  const create = async (name: string, parentId: string | null, label: string) => {
    const made = await upsertCategory(ctx, actor, owner.ref, crypto.randomUUID(), {
      kind,
      name,
      parentId,
    });
    rc.staged.categories.push({ owner: owner.name, name: label });
    return made.id;
  };
  const parent =
    (await find(row.category, null)) ?? (await create(row.category, null, row.category));
  if (!row.subcategory) return parent;
  return (
    (await find(row.subcategory, parent)) ??
    (await create(row.subcategory, parent, `${row.category} / ${row.subcategory}`))
  );
}

async function missingTags(
  ctx: AppDeps,
  owner: { ref: OwnerRef; name: string },
  names: string[],
): Promise<string[]> {
  if (names.length === 0) return [];
  const known = await ctx.db
    .select({ name: tags.name })
    .from(tags)
    .where(
      and(
        eq(tags.ownerType, owner.ref.ownerType),
        eq(tags.ownerId, owner.ref.ownerId),
        inArray(tags.name, names),
      ),
    );
  const have = new Set(known.map((t) => t.name));
  return names.filter((n) => !have.has(n));
}

async function importRow(
  ctx: AppDeps,
  actor: Actor,
  row: ImportRow,
  rc: RowContext,
): Promise<TransactionDto> {
  const owner = ownerFor(row, rc);
  const precisions = await precisionsFor(ctx.db, owner.ref);
  await ensureCurrency(ctx, actor, owner, row.currency, precisions, rc);
  if (row.destinationCurrency) {
    await ensureCurrency(ctx, actor, owner, row.destinationCurrency, precisions, rc);
  }
  const minor = (text: string, currency: string) => {
    try {
      return parseAmount(text, precisions.get(currency)!);
    } catch (err) {
      if (err instanceof DomainError) {
        throw new ValidationError(
          err.code,
          `${err.message} (${currency} has ${precisions.get(currency)} decimals)`,
        );
      }
      throw err;
    }
  };

  const accountId = await accountFor(ctx, actor, owner, row.account, row.currency, rc);
  const input: TransactionInput = {
    type: row.kind,
    occurredAt: row.occurredAt,
    currency: row.currency,
    amount: minor(row.amount, row.currency),
    name: row.name || null,
    notes: row.notes || null,
    tags: row.tags,
    accountId,
  };
  switch (row.kind) {
    case 'expense':
    case 'earning':
      input.categoryId = await categoryFor(ctx, actor, owner, row.kind, row, rc);
      break;
    case 'transfer':
      input.destinationAccountId = await accountFor(
        ctx,
        actor,
        owner,
        row.destinationAccount,
        row.currency,
        rc,
      );
      input.fee = row.fee ? minor(row.fee, row.currency) : 0n;
      break;
    case 'conversion':
      input.destinationCurrency = row.destinationCurrency;
      input.destinationAmount = minor(row.destinationAmount, row.destinationCurrency);
      break;
    case 'adjustment':
      break;
  }

  if (rc.options.duplicates === 'skip' && (await isDuplicate(ctx, input))) throw new DuplicateRow();

  const newTags = await missingTags(ctx, owner, row.tags);
  const { dto } = await upsertTransaction(ctx, actor, crypto.randomUUID(), input);
  for (const name of newTags) rc.staged.tags.push({ owner: owner.name, name });
  return dto;
}

async function isDuplicate(ctx: AppDeps, input: TransactionInput): Promise<boolean> {
  const [hit] = await ctx.db
    .select({ id: transactions.id })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, input.accountId),
        eq(transactions.type, input.type),
        eq(transactions.occurredAt, input.occurredAt),
        eq(transactions.amount, input.amount!),
        eq(transactions.currency, input.currency),
        input.name ? eq(transactions.name, input.name) : isNull(transactions.name),
        eq(transactions.skipped, false),
        input.destinationAccountId
          ? eq(transactions.destinationAccountId, input.destinationAccountId)
          : undefined,
        input.destinationCurrency
          ? eq(transactions.destinationCurrency, input.destinationCurrency)
          : undefined,
        input.destinationAmount !== undefined
          ? eq(transactions.destinationAmount, input.destinationAmount)
          : undefined,
      ),
    )
    .limit(1);
  return hit !== undefined;
}
