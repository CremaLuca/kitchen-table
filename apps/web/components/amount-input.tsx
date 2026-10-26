'use client';

import { formatAmount } from '@kitchen-table/domain';
import { useEffect, useState } from 'react';
import { isAmountPrefix, parseAmountText } from '../lib/money';
import { Input } from './ui/input';

interface AmountInputProps {
  /** Minor units, or null while empty/incomplete. */
  value: bigint | null;
  onChange: (value: bigint | null) => void;
  precision: number;
  allowNegative?: boolean;
  id?: string;
  'aria-label'?: string;
  className?: string;
}

/** Text field for a major-unit amount; reports minor units and refuses digits beyond the precision. */
export function AmountInput({
  value,
  onChange,
  precision,
  allowNegative = false,
  ...rest
}: AmountInputProps) {
  const [text, setText] = useState(() => (value === null ? '' : formatAmount(value, precision)));

  // Follow external changes (e.g. a recomputed conversion amount) without clobbering typing.
  useEffect(() => {
    if (parseAmountText(text, precision) !== value) {
      setText(value === null ? '' : formatAmount(value, precision));
    }
  }, [value, precision]);

  return (
    <Input
      {...rest}
      inputMode={allowNegative ? 'text' : 'decimal'}
      autoComplete="off"
      value={text}
      onChange={(e) => {
        const next = e.target.value;
        if (!isAmountPrefix(next, precision, allowNegative)) return;
        setText(next);
        onChange(parseAmountText(next, precision));
      }}
    />
  );
}
