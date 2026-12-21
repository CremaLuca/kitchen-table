import { DomainError, parseDecimal } from './money';
import { isLocalDate, zonedDateTimeToInstant } from './time';

export const IMPORT_TYPES = ['expense', 'earning', 'transfer', 'adjustment'] as const;
export type ImportType = (typeof IMPORT_TYPES)[number];

/** A row of the export file with names resolved to nothing yet and amounts still as decimal text. */
export interface ImportRow {
  occurredAt: Date;
  /** `transfer` with one account and two currencies is a conversion. */
  kind: 'expense' | 'earning' | 'transfer' | 'conversion' | 'adjustment';
  name: string;
  notes: string;
  tags: string[];
  category: string;
  subcategory: string;
  owner: string;
  /** Source account; for earnings the destination account. */
  account: string;
  destinationAccount: string;
  currency: string;
  /** Major units; signed for adjustments, positive otherwise. */
  amount: string;
  destinationCurrency: string;
  destinationAmount: string;
  /** Transfers only; empty when the file has none. */
  fee: string;
}

export type RowResult = { ok: true; row: ImportRow } | { ok: false; code: string; message: string };

export interface ParsedRow {
  /** Spreadsheet row number: the header is row 1. */
  row: number;
  result: RowResult;
}

export const CURRENCY_CODE_RE = /^[A-Z][A-Z0-9_]{1,9}$/;

const REQUIRED_COLUMNS = ['datetime', 'type'] as const;

/** RFC 4180 records; blank lines come back as `['']` so row numbers stay true. */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  let closed = false;
  let pending = false;
  const endField = () => {
    record.push(field);
    field = '';
    closed = false;
  };
  const endRecord = () => {
    endField();
    records.push(record);
    record = [];
    pending = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
      continue;
    }
    if (ch === ',') {
      endField();
      pending = true;
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRecord();
    } else if (closed) {
      throw new DomainError(
        'invalid_csv',
        `Unexpected text after a closing quote (record ${records.length + 1})`,
      );
    } else if (ch === '"' && field === '') {
      quoted = true;
      pending = true;
    } else {
      field += ch;
      pending = true;
    }
  }
  if (quoted) throw new DomainError('invalid_csv', 'Unterminated quoted field');
  if (pending || field !== '' || record.length > 0) endRecord();
  return records;
}

const FORMULA_ESCAPED = /^'[=+\-@\t\r]/;

/** One CSV line (no line break), quoting cells that need it. */
export function formatCsvRow(cells: readonly string[]): string {
  return cells.map((v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',');
}

/** Undoes the export's formula guard. A literal leading apostrophe before those characters is lost. */
export function unescapeText(value: string): string {
  return FORMULA_ESCAPED.test(value) ? value.slice(1) : value;
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i;
const LOCAL_DATE_TIME = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/;

/** ISO instant, or a local date / date-time read in `timeZone`. */
export function parseImportInstant(value: string, timeZone: string): Date {
  const v = value.trim();
  if (ISO_INSTANT.test(v)) {
    const at = new Date(v);
    if (!Number.isNaN(at.getTime())) return at;
  } else {
    const m = LOCAL_DATE_TIME.exec(v);
    if (m && isLocalDate(m[1]!)) {
      const [h, min, s] = [Number(m[2] ?? 0), Number(m[3] ?? 0), Number(m[4] ?? 0)];
      if (h < 24 && min < 60 && s < 60) {
        const pad = (n: number) => String(n).padStart(2, '0');
        return zonedDateTimeToInstant(m[1]!, `${pad(h)}:${pad(min)}:${pad(s)}`, timeZone);
      }
    }
  }
  throw new DomainError('invalid_datetime', `Invalid date or time "${value}"`);
}

class RowError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const fail = (code: string, message: string): never => {
  throw new RowError(code, message);
};

function currencyOf(value: string, label: string): string {
  const code = value.trim().toUpperCase();
  if (!CURRENCY_CODE_RE.test(code)) return fail('invalid_currency', `Invalid ${label} "${value}"`);
  return code;
}

/** Validates decimal text: `signed` (adjustments) is non-zero, `positive` above zero, `non-negative` zero or more. */
function amountOf(
  value: string,
  label: string,
  mode: 'signed' | 'positive' | 'non-negative',
): string {
  const text = value.trim();
  let units: bigint;
  try {
    units = parseDecimal(text).units;
  } catch {
    return fail('invalid_amount', `Invalid ${label} "${value}"`);
  }
  if (mode === 'signed' && units === 0n) return fail('invalid_amount', `${label} cannot be zero`);
  if (mode === 'positive' && units <= 0n)
    return fail('invalid_amount', `${label} must be positive`);
  if (mode === 'non-negative' && units < 0n)
    return fail('invalid_amount', `${label} cannot be negative`);
  return text.replace(/^\+/, '');
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Maps one cell record (keyed by column name) to a row, or says why it cannot be imported. */
export function mapRow(cells: Record<string, string>, timeZone: string): RowResult {
  const get = (key: string) => cells[key]?.trim() ?? '';
  const text = (key: string) => unescapeText(get(key)).trim();
  try {
    const typeText = get('type').toLowerCase();
    if (!(IMPORT_TYPES as readonly string[]).includes(typeText)) {
      return fail('invalid_type', `Unknown type "${get('type')}"`);
    }
    const type = typeText as ImportType;
    let occurredAt: Date;
    try {
      occurredAt = parseImportInstant(get('datetime'), timeZone);
    } catch (err) {
      if (err instanceof DomainError) return fail(err.code, err.message);
      throw err;
    }

    const row: ImportRow = {
      occurredAt,
      kind: type,
      name: text('name'),
      notes: text('notes'),
      tags: text('tags')
        .split(';')
        .map((t) => t.trim())
        .filter(Boolean),
      category: '',
      subcategory: '',
      owner: text('owner'),
      account: '',
      destinationAccount: '',
      currency: '',
      amount: '',
      destinationCurrency: '',
      destinationAmount: '',
      fee: '',
    };

    const source = (mode: 'signed' | 'positive' | 'non-negative' = 'positive') => ({
      account: text('source_account') || fail('missing_account', 'source_account is empty'),
      currency: currencyOf(get('source_currency'), 'source_currency'),
      amount: amountOf(get('source_amount'), 'source_amount', mode),
    });
    const destination = (mode: 'positive' | 'non-negative' = 'positive') => ({
      account:
        text('destination_account') || fail('missing_account', 'destination_account is empty'),
      currency: currencyOf(get('destination_currency'), 'destination_currency'),
      amount: amountOf(get('destination_amount'), 'destination_amount', mode),
    });

    switch (type) {
      case 'expense':
      case 'earning': {
        const side = type === 'expense' ? source('non-negative') : destination('non-negative');
        Object.assign(row, { account: side.account, currency: side.currency, amount: side.amount });
        row.category = text('category');
        row.subcategory = text('subcategory');
        if (row.subcategory && !row.category) {
          return fail('invalid_category', 'subcategory needs a category');
        }
        break;
      }
      case 'adjustment': {
        const side = source('signed');
        Object.assign(row, { account: side.account, currency: side.currency, amount: side.amount });
        break;
      }
      case 'transfer': {
        const from = source();
        const to = destination();
        Object.assign(row, { account: from.account, currency: from.currency, amount: from.amount });
        if (sameName(from.account, to.account)) {
          if (from.currency === to.currency) {
            return fail('same_account', 'A transfer needs two accounts, or two currencies');
          }
          row.kind = 'conversion';
          row.destinationCurrency = to.currency;
          row.destinationAmount = to.amount;
        } else {
          if (from.currency !== to.currency) {
            return fail('currency_mismatch', 'A transfer between accounts keeps one currency');
          }
          const a = parseDecimal(from.amount);
          const b = parseDecimal(to.amount);
          const scale = Math.max(a.scale, b.scale);
          if (
            a.units * 10n ** BigInt(scale - a.scale) !==
            b.units * 10n ** BigInt(scale - b.scale)
          ) {
            return fail('amount_mismatch', 'source_amount and destination_amount differ');
          }
          row.destinationAccount = to.account;
          if (get('fee')) row.fee = amountOf(get('fee'), 'fee', 'non-negative');
        }
        break;
      }
    }
    return { ok: true, row };
  } catch (err) {
    if (err instanceof RowError) return { ok: false, code: err.code, message: err.message };
    throw err;
  }
}

/**
 * Reads an export file. Header names are case-insensitive; unknown columns are ignored and optional
 * ones (including `owner`) may be missing. Throws `invalid_csv` when the file itself is unusable.
 */
export function readImportCsv(input: string, timeZone: string): ParsedRow[] {
  const records = parseCsv(input);
  const header = (records[0] ?? []).map((h) => h.trim().toLowerCase());
  const missing = REQUIRED_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length > 0) {
    throw new DomainError('invalid_csv', `Missing column: ${missing.join(', ')}`);
  }
  const rows: ParsedRow[] = [];
  records.forEach((record, index) => {
    if (index === 0 || (record.length === 1 && record[0]!.trim() === '')) return;
    const cells: Record<string, string> = {};
    header.forEach((name, i) => {
      if (name) cells[name] = record[i] ?? '';
    });
    rows.push({ row: index + 1, result: mapRow(cells, timeZone) });
  });
  return rows;
}
