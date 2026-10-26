'use client';

import { useMutation } from '@tanstack/react-query';
import { Pencil, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { api, unwrap } from '../../lib/api';
import { useErrorText } from '../../lib/hooks';
import { keys, useCurrencies } from '../../lib/queries';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '../ui/button';
import { ErrorText, Field } from '../ui/field';
import { Input } from '../ui/input';
import { Section } from './profile';

export function CurrenciesSection() {
  const t = useTranslations('settings');
  const errorText = useErrorText();
  const client = useQueryClient();
  const currencies = useCurrencies().data ?? [];
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [precision, setPrecision] = useState('2');
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const refresh = () => client.invalidateQueries({ queryKey: keys.data });

  const save = useMutation({
    mutationFn: (c: { code: string; name: string; precision: number; updatedAt?: string }) =>
      unwrap(
        api.PUT('/api/v1/currencies/{code}', {
          params: { path: { code: c.code } },
          body: {
            name: c.name,
            precision: c.precision,
            ...(c.updatedAt ? { updatedAt: c.updatedAt } : {}),
          },
        }),
      ),
    onSuccess: refresh,
  });

  const remove = useMutation({
    mutationFn: (c: string) =>
      unwrap(api.DELETE('/api/v1/currencies/{code}', { params: { path: { code: c } } })),
    onSuccess: refresh,
  });

  const add = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(
      {
        code: code.trim().toUpperCase(),
        name: name.trim(),
        precision: Number(precision),
        ...(updatedAt ? { updatedAt } : {}),
      },
      {
        onSuccess: () => {
          setCode('');
          setName('');
          setUpdatedAt(null);
        },
      },
    );
  };

  return (
    <Section title={t('currencies')}>
      <ul>
        {currencies.map((c) => (
          <li key={c.code} className="flex items-center justify-between py-1 text-sm">
            <span>
              <span className="font-medium">{c.code}</span> {c.name}{' '}
              <span className="text-xs text-muted-foreground">
                {t('precision')}: {c.precision}
              </span>
            </span>
            {c.isCustom && (
              <span className="flex">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('editCurrency')}
                  onClick={() => {
                    setCode(c.code);
                    setName(c.name);
                    setPrecision(String(c.precision));
                    setUpdatedAt(c.updatedAt);
                  }}
                >
                  <Pencil className="size-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('deleteCurrency')}
                  onClick={() => remove.mutate(c.code)}
                >
                  <Trash2 className="size-4" />
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">{t('precisionLocked')}</p>
      <form onSubmit={add} className="grid grid-cols-3 gap-3">
        <Field label={t('currencyCode')}>
          <Input
            required
            readOnly={updatedAt !== null}
            pattern="[A-Za-z][A-Za-z0-9_]{1,9}"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </Field>
        <Field label={t('currencyName')} className="col-span-2">
          <Input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('precision')}>
          <Input
            type="number"
            min={0}
            max={18}
            required
            value={precision}
            onChange={(e) => setPrecision(e.target.value)}
          />
        </Field>
        <div className="col-span-3 flex flex-col gap-2">
          <ErrorText message={errorText(save.error ?? remove.error)} />
          <Button type="submit" disabled={save.isPending} className="self-end">
            {t('addCurrency')}
          </Button>
        </div>
      </form>
    </Section>
  );
}
