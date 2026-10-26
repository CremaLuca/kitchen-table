import { parseDecimal } from './money';
import { addDays, daysInMonth, formatLocalDate, isLocalDate, type LocalDate } from './time';
import { TRANSACTION_TYPES, type TransactionType } from './types';

export type SearchTextField =
  'name' | 'note' | 'tag' | 'account' | 'category' | 'currency' | 'owner';

export interface AmountBound {
  /** Decimal string in major units. */
  value: string;
  inclusive: boolean;
}

export type SearchTerm =
  | { kind: 'text'; field: SearchTextField | 'any'; value: string }
  | { kind: 'type'; values: TransactionType[] }
  | { kind: 'amount'; min?: AmountBound; max?: AmountBound }
  | { kind: 'date'; from?: LocalDate; to?: LocalDate };

export interface SearchQuery {
  terms: SearchTerm[];
  errors: string[];
}

export const SEARCH_KEYWORDS = [
  'name',
  'note',
  'tag',
  'type',
  'account',
  'category',
  'amount',
  'date',
  'currency',
  'owner',
] as const;
// Keywords are written with a leading underscore: `_note: text`.
const KEYWORD_RE = new RegExp(`(?:^|\\s)_(${SEARCH_KEYWORDS.join('|')}):`, 'gi');

function unquote(s: string): string {
  const t = s.trim();
  return t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t;
}

function isDecimal(s: string): boolean {
  try {
    parseDecimal(s);
    return true;
  } catch {
    return false;
  }
}

function parseAmountTerm(raw: string): SearchTerm | null {
  const range = /^(-?[\d.]+)\.\.(-?[\d.]+)$/.exec(raw);
  if (range) {
    if (!isDecimal(range[1]!) || !isDecimal(range[2]!)) return null;
    return {
      kind: 'amount',
      min: { value: range[1]!, inclusive: true },
      max: { value: range[2]!, inclusive: true },
    };
  }
  const m = /^(>=|<=|>|<|=)?\s*(-?[\d.]+)$/.exec(raw);
  if (!m || !isDecimal(m[2]!)) return null;
  const value = m[2]!;
  switch (m[1]) {
    case '>':
      return { kind: 'amount', min: { value, inclusive: false } };
    case '>=':
      return { kind: 'amount', min: { value, inclusive: true } };
    case '<':
      return { kind: 'amount', max: { value, inclusive: false } };
    case '<=':
      return { kind: 'amount', max: { value, inclusive: true } };
    default:
      return { kind: 'amount', min: { value, inclusive: true }, max: { value, inclusive: true } };
  }
}

/** Expands `YYYY`, `YYYY-MM` or `YYYY-MM-DD` to an inclusive day range. */
function expandDate(s: string): { from: LocalDate; to: LocalDate } | null {
  if (/^\d{4}$/.test(s)) return { from: `${s}-01-01`, to: `${s}-12-31` };
  const ym = /^(\d{4})-(\d{2})$/.exec(s);
  if (ym) {
    const year = Number(ym[1]);
    const month = Number(ym[2]);
    if (month < 1 || month > 12) return null;
    return {
      from: formatLocalDate(year, month, 1),
      to: formatLocalDate(year, month, daysInMonth(year, month)),
    };
  }
  return isLocalDate(s) ? { from: s, to: s } : null;
}

function parseDateTerm(raw: string): SearchTerm | null {
  const range = /^(\S*)\.\.(\S*)$/.exec(raw);
  if (range && (range[1] || range[2])) {
    const a = range[1] ? expandDate(range[1]) : undefined;
    const b = range[2] ? expandDate(range[2]) : undefined;
    if ((range[1] && !a) || (range[2] && !b)) return null;
    return { kind: 'date', ...(a ? { from: a.from } : {}), ...(b ? { to: b.to } : {}) };
  }
  const m = /^(>=|<=|>|<|=)?\s*(\S+)$/.exec(raw);
  const d = m ? expandDate(m[2]!) : null;
  if (!m || !d) return null;
  switch (m[1]) {
    case '>':
      return { kind: 'date', from: addDays(d.to, 1) };
    case '>=':
      return { kind: 'date', from: d.from };
    case '<':
      return { kind: 'date', to: addDays(d.from, -1) };
    case '<=':
      return { kind: 'date', to: d.to };
    default:
      return { kind: 'date', from: d.from, to: d.to };
  }
}

/**
 * `a transaction _type: earning` -> free text "a transaction" over all fields plus a type filter.
 * A keyword's value runs until the next keyword.
 */
export function parseSearch(input: string): SearchQuery {
  const terms: SearchTerm[] = [];
  const errors: string[] = [];
  const matches = [...input.matchAll(KEYWORD_RE)];

  const lead = unquote(input.slice(0, matches[0]?.index ?? input.length));
  if (lead) terms.push({ kind: 'text', field: 'any', value: lead });

  matches.forEach((m, i) => {
    const keyword = m[1]!.toLowerCase();
    const start = (m.index ?? 0) + m[0].length;
    const end = matches[i + 1]?.index ?? input.length;
    const raw = unquote(input.slice(start, end));
    if (!raw) {
      errors.push(`empty value for "${keyword}"`);
      return;
    }
    if (keyword === 'type') {
      const values = raw
        .split(/[,\s]+/)
        .filter(Boolean)
        .map((v) => v.toLowerCase());
      const bad = values.filter((v) => !(TRANSACTION_TYPES as readonly string[]).includes(v));
      if (bad.length > 0) errors.push(`unknown type "${bad.join(', ')}"`);
      else terms.push({ kind: 'type', values: values as TransactionType[] });
    } else if (keyword === 'amount') {
      const t = parseAmountTerm(raw);
      if (t) terms.push(t);
      else errors.push(`invalid amount "${raw}"`);
    } else if (keyword === 'date') {
      const t = parseDateTerm(raw);
      if (t) terms.push(t);
      else errors.push(`invalid date "${raw}"`);
    } else {
      terms.push({ kind: 'text', field: keyword as SearchTextField, value: raw });
    }
  });

  return { terms, errors };
}
