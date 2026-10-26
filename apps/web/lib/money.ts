import { formatAmount, parseAmount } from '@kitchen-table/domain';

/** Locale-grouped amount with its currency code, exact for any size and precision. */
export function formatMoney(
  minor: bigint | string,
  currency: string,
  precision: number,
  locale: string,
): string {
  const major = formatAmount(BigInt(minor), precision);
  const text = new Intl.NumberFormat(locale, {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  }).format(major as `${number}`);
  return `${text} ${currency}`;
}

/** Parses what a user typed (either "," or "." as separator); null while empty or incomplete. */
export function parseAmountText(text: string, precision: number): bigint | null {
  const t = text
    .trim()
    .replace(',', '.')
    .replace(/^(-?)\./, '$10.')
    .replace(/\.$/, '');
  if (t === '' || t === '-') return null;
  try {
    return parseAmount(t, precision);
  } catch {
    return null;
  }
}

/** True when `text` can still become a valid amount by typing more. */
export function isAmountPrefix(text: string, precision: number, allowNegative: boolean): boolean {
  const m = /^(-?)(\d*)(?:[.,](\d*))?$/.exec(text);
  if (!m) return false;
  if (m[1] && !allowNegative) return false;
  const hasSeparator = /[.,]/.test(text);
  if (hasSeparator && precision === 0) return false;
  return (m[3] ?? '').length <= precision;
}

/** Locale-grouped amount at full precision, without currency, e.g. "1,500.00". */
export function formatFixed(minor: bigint | string, precision: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  }).format(formatAmount(BigInt(minor), precision) as `${number}`);
}
