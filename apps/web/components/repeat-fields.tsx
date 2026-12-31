import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Frequency } from '../lib/types';
import { Disclosure } from './ui/disclosure';
import { Field } from './ui/field';
import { Input, Select } from './ui/input';

const FREQUENCIES: Frequency[] = ['daily', 'weekly', 'monthly', 'yearly'];

export interface RepeatValue {
  frequency: Frequency | '';
  every: string;
  until: string;
}

export function RepeatFields({
  value,
  onChange,
  inSeries,
}: {
  value: RepeatValue;
  onChange: (value: RepeatValue) => void;
  /** A transaction of a series cannot be switched to "does not repeat". */
  inSeries: boolean;
}) {
  const t = useTranslations('transaction');
  const [open, setOpen] = useState(Boolean(value.frequency));
  return (
    <Disclosure
      id="transaction-repeat"
      label={t('repeat.label')}
      summary={value.frequency ? t(`repeat.${value.frequency}`) : null}
      open={open}
      onToggle={() => setOpen((o) => !o)}
      tabIndex={-1}
    >
      <Field label={t('repeat.label')}>
        <Select
          value={value.frequency}
          onChange={(e) => onChange({ ...value, frequency: e.target.value as Frequency | '' })}
        >
          {!inSeries && <option value="">{t('repeat.none')}</option>}
          {FREQUENCIES.map((f) => (
            <option key={f} value={f}>
              {t(`repeat.${f}`)}
            </option>
          ))}
        </Select>
      </Field>
      {value.frequency && (
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('repeat.every')}>
            <Input
              inputMode="numeric"
              value={value.every}
              onChange={(e) => {
                if (/^\d{0,4}$/.test(e.target.value)) onChange({ ...value, every: e.target.value });
              }}
            />
          </Field>
          <Field label={t('repeat.until')}>
            <Input
              type="date"
              value={value.until}
              onChange={(e) => onChange({ ...value, until: e.target.value })}
            />
          </Field>
        </div>
      )}
    </Disclosure>
  );
}
