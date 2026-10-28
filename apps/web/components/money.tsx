'use client';

import { useLocale } from 'next-intl';
import { useCurrencies } from '../lib/queries';
import { formatMoney, formatMoneyParts } from '../lib/money';
import type { OwnerRef } from '../lib/types';
import { cn } from '../lib/utils';
import { Select } from './ui/input';

export const sameOwner = (a: OwnerRef, b: OwnerRef) =>
  a.ownerType === b.ownerType && a.ownerId === b.ownerId;

/**
 * Precision lookup for a currency code; unknown codes fall back to 2 until currencies load.
 * Currencies belong to an owner: pass it when known, otherwise the first match wins.
 */
export function useCurrencyPrecision(owner?: OwnerRef): (code: string) => number {
  const { data } = useCurrencies();
  return (code) =>
    data?.find((c) => c.code === code && (!owner || sameOwner(c, owner)))?.precision ?? 2;
}

export function CurrencySelect({
  value,
  onChange,
  id,
  className,
  owner,
  only,
  tabIndex,
  'aria-label': ariaLabel,
}: {
  value: string;
  onChange: (code: string) => void;
  id?: string;
  className?: string;
  /** Only this owner's currencies; without it each code is listed once. */
  owner?: OwnerRef | undefined;
  /** Restrict the list to these codes. */
  only?: readonly string[] | undefined;
  tabIndex?: number;
  /** Needed only outside a labelled `Field`. */
  'aria-label'?: string;
}) {
  const { data } = useCurrencies();
  const seen = new Set<string>();
  const list = (data ?? []).filter((c) => {
    if (only && !only.includes(c.code)) return false;
    if (owner ? !sameOwner(c, owner) : seen.has(c.code)) return false;
    seen.add(c.code);
    return true;
  });
  return (
    <Select
      id={id}
      aria-label={ariaLabel}
      className={className}
      tabIndex={tabIndex}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {list.map((c) => (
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
  precision: given,
  tone = 'neutral',
  className,
  split = false,
}: {
  amount: bigint | string;
  currency: string;
  /** Set when the server says owners disagree on the precision of this code. */
  precision?: number | undefined;
  tone?: 'earning' | 'expense' | 'neutral';
  className?: string;
  /** Renders number and currency as two cells (right and left aligned) for a parent grid. */
  split?: boolean;
}) {
  const locale = useLocale();
  const known = useCurrencyPrecision()(currency);
  const precision = given ?? known;
  const classes = cn(
    'tabular-nums',
    tone === 'earning' && 'text-earning',
    tone === 'expense' && 'text-expense',
    className,
  );
  if (split) {
    const parts = formatMoneyParts(amount, currency, precision, locale);
    return (
      <>
        <span className={cn(classes, 'text-right')}>{parts.number}</span>{' '}
        <span className={cn(classes, 'text-left')}>{parts.currency}</span>
      </>
    );
  }
  return <span className={classes}>{formatMoney(amount, currency, precision, locale)}</span>;
}
