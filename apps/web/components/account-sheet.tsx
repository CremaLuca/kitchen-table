'use client';

import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { api, newId, unwrap } from '../lib/api';
import { useErrorText } from '../lib/hooks';
import { useCurrencies, useInvalidateData } from '../lib/queries';
import type { Account } from '../lib/types';
import { AmountInput } from './amount-input';
import { AutocompleteInput } from './autocomplete-input';
import { CurrencySelect, useCurrencyPrecision } from './money';
import { Button } from './ui/button';
import { ErrorText, Field, Textarea } from './ui/field';
import { Input } from './ui/input';
import { Sheet } from './ui/sheet';

/** Create or edit an account; the opening balance can only be set on creation. */
export function AccountSheet({
  open,
  onOpenChange,
  account,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account: Account | null;
}) {
  const t = useTranslations('accounts');
  const tc = useTranslations('common');
  const ready = useCurrencies().data !== undefined;
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={account ? t('editTitle') : t('createTitle')}
    >
      {open &&
        (ready ? (
          <AccountForm account={account} onDone={() => onOpenChange(false)} />
        ) : (
          <p className="text-sm text-muted-foreground">{tc('loading')}</p>
        ))}
    </Sheet>
  );
}

function AccountForm({ account, onDone }: { account: Account | null; onDone: () => void }) {
  const t = useTranslations('accounts');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const invalidate = useInvalidateData();
  const currencies = useCurrencies().data ?? [];
  const precisionOf = useCurrencyPrecision();

  const [id] = useState(() => account?.id ?? newId());
  const [name, setName] = useState(account?.name ?? '');
  const [type, setType] = useState(account?.type ?? '');
  const [description, setDescription] = useState(account?.description ?? '');
  const [currency, setCurrency] = useState(
    account?.defaultCurrency ??
      currencies.find((c) => c.code === 'EUR')?.code ??
      currencies[0]?.code ??
      '',
  );
  const [hidden, setHidden] = useState(account?.hidden ?? false);
  const [initial, setInitial] = useState<bigint | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT('/api/v1/accounts/{id}', {
          params: { path: { id } },
          body: {
            name: name.trim(),
            type: type.trim(),
            description: description.trim() || null,
            defaultCurrency: currency,
            hidden,
            ...(account ? { updatedAt: account.updatedAt } : {}),
            ...(!account && initial ? { initialBalance: String(initial) } : {}),
          },
        }),
      ),
    onSuccess: async () => {
      await invalidate();
      onDone();
    },
  });

  const remove = useMutation({
    mutationFn: () => unwrap(api.DELETE('/api/v1/accounts/{id}', { params: { path: { id } } })),
    onSuccess: async () => {
      await invalidate();
      onDone();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <Field label={t('name')}>
        <Input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label={t('type')}>
        <AutocompleteInput kind="accountType" value={type} onChange={setType} maxLength={100} />
      </Field>
      <Field label={t('description')}>
        <Textarea value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <Field label={t('currency')}>
        <CurrencySelect value={currency} onChange={setCurrency} />
      </Field>
      {!account && (
        <Field label={t('initialBalance')}>
          <AmountInput
            value={initial}
            onChange={setInitial}
            precision={precisionOf(currency)}
            allowNegative
          />
        </Field>
      )}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
        {t('hidden')}
      </label>

      {confirmDelete && (
        <p role="alert" className="text-sm text-red-600">
          {t('deleteWarning')}
        </p>
      )}
      <ErrorText message={errorText(save.error ?? remove.error)} />

      <div className="flex gap-2">
        {account &&
          (confirmDelete ? (
            <Button variant="outline" onClick={() => remove.mutate()} disabled={remove.isPending}>
              {t('deleteConfirm')}
            </Button>
          ) : (
            <Button variant="outline" onClick={() => setConfirmDelete(true)}>
              {tc('delete')}
            </Button>
          ))}
        <Button
          type="submit"
          className="ml-auto"
          disabled={save.isPending || name.trim() === '' || type.trim() === ''}
        >
          {tc('save')}
        </Button>
      </div>
    </form>
  );
}
