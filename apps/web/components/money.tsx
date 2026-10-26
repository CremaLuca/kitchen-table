'use client';

import { useLocale } from 'next-intl';
import { useCurrencies } from '../lib/queries';
import { formatMoney } from '../lib/money';
import { cn } from '../lib/utils';
import { Select } from './ui/input';

/** Precision lookup for a currency code; unknown codes fall back to 2 until currencies load. */
export function useCurrencyPrecision(): (code: string) => number {
  const { data } = useCurrencies();
  return (code) => data?.find((c) => c.code === code)?.precision ?? 2;
}

export function CurrencySelect({
  value,
  onChange,
  id,
  className,
  'aria-label': ariaLabel,
}: {
  value: string;
  onChange: (code: string) => void;
  id?: string;
  className?: string;
  /** Needed only outside a labelled `Field`. */
  'aria-label'?: string;
}) {
  const { data } = useCurrencies();
  return (
    <Select
      id={id}
      aria-label={ariaLabel}
      className={className}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {(data ?? []).map((c) => (
        <option key={c.code} value={c.code}>
          {c.code} - {c.name}
        </option>
      ))}
    </Select>
  );
}

/** Formatted amount; `tone` colors it with the user's earning/expense colors. */
export function Money({
  amount,
  currency,
  tone = 'neutral',
  className,
}: {
  amount: bigint | string;
  currency: string;
  tone?: 'earning' | 'expense' | 'neutral';
  className?: string;
}) {
  const locale = useLocale();
  const precision = useCurrencyPrecision()(currency);
  return (
    <span
      className={cn(
        'tabular-nums',
        tone === 'earning' && 'text-earning',
        tone === 'expense' && 'text-expense',
        className,
      )}
    >
      {formatMoney(amount, currency, precision, locale)}
    </span>
  );
}
