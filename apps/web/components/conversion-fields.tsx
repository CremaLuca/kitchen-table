import { useTranslations } from 'next-intl';
import type { ConversionField, ConversionState } from '../lib/conversion';
import { AmountInput } from './amount-input';
import { CurrencySelect } from './money';
import type { OwnerRef } from '../lib/types';
import { Field } from './ui/field';
import { Input } from './ui/input';

export function ConversionFields({
  conversion,
  currency,
  precision,
  owner,
  onEdit,
  onCurrencyChange,
}: {
  conversion: ConversionState;
  currency: string;
  precision: number;
  owner: OwnerRef | undefined;
  onEdit: (field: ConversionField, next: Partial<ConversionState>) => void;
  onCurrencyChange: (code: string) => void;
}) {
  const t = useTranslations('transaction');
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('destinationAmount')}>
          <AmountInput
            value={conversion.destination}
            precision={precision}
            onChange={(v) => onEdit('destination', { destination: v })}
          />
        </Field>
        <Field label={t('destinationCurrency')}>
          <CurrencySelect value={currency} owner={owner} onChange={onCurrencyChange} />
        </Field>
      </div>
      <Field label={t('rate')}>
        <Input
          inputMode="decimal"
          autoComplete="off"
          value={conversion.rate}
          onChange={(e) => {
            if (/^[\d.,]*$/.test(e.target.value)) onEdit('rate', { rate: e.target.value });
          }}
        />
      </Field>
    </>
  );
}
