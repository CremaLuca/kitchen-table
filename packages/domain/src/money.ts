export class DomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export type RoundingMode = 'half-away' | 'half-even' | 'floor' | 'ceil' | 'trunc';

export const MAX_PRECISION = 18;

export const pow10 = (n: number): bigint => 10n ** BigInt(n);

export function assertPrecision(precision: number): void {
  if (!Number.isInteger(precision) || precision < 0 || precision > MAX_PRECISION) {
    throw new DomainError(
      'invalid_precision',
      `precision must be an integer in 0..${MAX_PRECISION}`,
    );
  }
}

const abs = (n: bigint): bigint => (n < 0n ? -n : n);

/** Integer division n/d with rounding; d must be positive. */
export function divRound(n: bigint, d: bigint, mode: RoundingMode = 'half-away'): bigint {
  if (d <= 0n) throw new DomainError('invalid_divisor', 'divisor must be positive');
  const q = n / d;
  const r = n % d;
  if (r === 0n) return q;
  const negative = n < 0n;
  switch (mode) {
    case 'trunc':
      return q;
    case 'floor':
      return negative ? q - 1n : q;
    case 'ceil':
      return negative ? q : q + 1n;
    case 'half-away': {
      if (2n * abs(r) >= d) return negative ? q - 1n : q + 1n;
      return q;
    }
    case 'half-even': {
      const twice = 2n * abs(r);
      if (twice > d || (twice === d && q % 2n !== 0n)) return negative ? q - 1n : q + 1n;
      return q;
    }
  }
}

export interface Decimal {
  /** value = units / 10^scale */
  units: bigint;
  scale: number;
}

const DECIMAL_RE = /^([+-]?)(\d+)(?:\.(\d+))?$/;

export function parseDecimal(input: string): Decimal {
  const m = DECIMAL_RE.exec(input.trim());
  if (!m) throw new DomainError('invalid_decimal', `invalid decimal: "${input}"`);
  const frac = m[3] ?? '';
  const units = BigInt(m[2]! + frac);
  return { units: m[1] === '-' ? -units : units, scale: frac.length };
}

export function formatDecimal(units: bigint, scale: number): string {
  const negative = units < 0n;
  const digits = abs(units)
    .toString()
    .padStart(scale + 1, '0');
  const int = digits.slice(0, digits.length - scale);
  const frac = digits.slice(digits.length - scale);
  return `${negative ? '-' : ''}${int}${scale > 0 ? `.${frac}` : ''}`;
}

/** Parses a major-unit decimal string into minor units; refuses to drop digits. */
export function parseAmount(input: string, precision: number): bigint {
  assertPrecision(precision);
  const { units, scale } = parseDecimal(input);
  if (scale > precision) {
    throw new DomainError(
      'too_many_decimals',
      `amount "${input}" has more than ${precision} decimals`,
    );
  }
  return units * pow10(precision - scale);
}

export function formatAmount(minor: bigint, precision: number): string {
  assertPrecision(precision);
  return formatDecimal(minor, precision);
}

/** Moves a minor-unit amount between precisions. */
export function rescale(
  minor: bigint,
  from: number,
  to: number,
  mode: RoundingMode = 'half-away',
): bigint {
  assertPrecision(from);
  assertPrecision(to);
  if (to >= from) return minor * pow10(to - from);
  return divRound(minor, pow10(from - to), mode);
}

/** Minor-unit amounts are serialized as plain integer strings. */
export function parseMinorUnits(input: string): bigint {
  if (!/^-?\d+$/.test(input)) throw new DomainError('invalid_amount', `invalid amount: "${input}"`);
  return BigInt(input);
}

export function sumByCurrency<T>(
  items: Iterable<T>,
  pick: (item: T) => { currency: string; amount: bigint } | null,
): Record<string, bigint> {
  const out: Record<string, bigint> = {};
  for (const item of items) {
    const p = pick(item);
    if (p) out[p.currency] = (out[p.currency] ?? 0n) + p.amount;
  }
  return out;
}
