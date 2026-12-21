'use client';

import { useMutation } from '@tanstack/react-query';
import { Pencil, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { ApiError, api, unwrap } from '../../lib/api';
import { useErrorText } from '../../lib/hooks';
import { keys, useCurrencies } from '../../lib/queries';
import type { OwnerRef } from '../../lib/types';
import { searchHref } from '../../lib/utils';
import { useQueryClient } from '@tanstack/react-query';
import { sameOwner } from '../money';
import { OwnerSelect, useOwnerChoice } from '../owner-select';
import { Button } from '../ui/button';
import { ErrorText, Field } from '../ui/field';
import { Input } from '../ui/input';
import { Section } from './profile';

export function CurrenciesSection() {
  const t = useTranslations('settings');
  const errorText = useErrorText();
  const client = useQueryClient();
  const { owners, current, choose } = useOwnerChoice();
  const currencies = (useCurrencies().data ?? []).filter((c) => !current || sameOwner(c, current));
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [precision, setPrecision] = useState('2');
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const refresh = () => client.invalidateQueries({ queryKey: keys.data });

  const save = useMutation({
    mutationFn: (c: {
      owner: OwnerRef;
      code: string;
      name: string;
      precision: number;
      updatedAt?: string;
    }) =>
      unwrap(
        api.PUT('/api/v1/currencies/{code}', {
          params: { path: { code: c.code } },
          body: {
            ownerType: c.owner.ownerType,
            ownerId: c.owner.ownerId,
            name: c.name,
            precision: c.precision,
            ...(c.updatedAt ? { updatedAt: c.updatedAt } : {}),
          },
        }),
      ),
    onSuccess: refresh,
  });

  const remove = useMutation({
    mutationFn: (c: { owner: OwnerRef; code: string }) =>
      unwrap(
        api.DELETE('/api/v1/currencies/{code}', {
          params: { path: { code: c.code }, query: { ...c.owner } },
        }),
      ),
    onSuccess: refresh,
  });

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!current) return;
    save.mutate(
      {
        owner: { ownerType: current.ownerType, ownerId: current.ownerId },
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
      {owners.length > 1 && current && (
        <OwnerSelect owners={owners} value={current} onChange={choose} />
      )}
      <ul>
        {currencies.map((c) => (
          <li key={c.code} className="flex items-center justify-between py-1 text-sm">
            <span>
              <span className="font-medium">{c.code}</span> {c.name}{' '}
              <span className="text-xs text-muted-foreground">
                {t('precision')}: {c.precision}
              </span>
            </span>
            {c.isCustom && (c.capabilities.write || c.capabilities.manage) && (
              <span className="flex">
                {c.capabilities.write && (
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
                )}
                {c.capabilities.manage && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('deleteCurrency')}
                    onClick={() => remove.mutate({ owner: c, code: c.code })}
                  >
                    <X className="size-4" />
                  </Button>
                )}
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
          {remove.error instanceof ApiError && remove.error.code === 'currency_in_use' ? (
            <p role="alert" className="flex flex-col gap-1 text-sm text-red-600">
              {t('currencyInUse', { code: remove.variables?.code ?? '' })}
              <Link
                href={searchHref('currency', remove.variables?.code ?? '')}
                className="font-medium underline"
              >
                {t('showCurrencyTransactions', { code: remove.variables?.code ?? '' })}
              </Link>
            </p>
          ) : (
            <ErrorText message={errorText(remove.error)} />
          )}
          <ErrorText message={errorText(save.error)} />
          <Button
            type="submit"
            disabled={save.isPending || !current?.capabilities.write}
            className="self-end"
          >
            {t('addCurrency')}
          </Button>
        </div>
      </form>
    </Section>
  );
}
