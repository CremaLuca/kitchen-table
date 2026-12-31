'use client';

import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { api, newId, unwrap } from '../lib/api';
import { useErrorText } from '../lib/hooks';
import { usePreferredCurrency } from '../lib/preferred-currency';
import { useAccountUsage, useCurrencies, useInvalidateData, useOwners } from '../lib/queries';
import type { Account, OwnerRef } from '../lib/types';
import { AccountTypeSelect } from './account-type-select';
import { AmountInput } from './amount-input';
import { CurrencySelect, sameOwner, useCurrencyPrecision } from './money';
import { OwnerSelect, useWritableOwners } from './owner-select';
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
  const currenciesReady = useCurrencies().data !== undefined;
  const ownersReady = useOwners().data !== undefined;
  const ready = currenciesReady && ownersReady;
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
  const writable = useWritableOwners();
  const preferred = usePreferredCurrency();

  const [id] = useState(() => account?.id ?? newId());
  const [owner, setOwner] = useState<OwnerRef>(
    account ?? writable[0] ?? { ownerType: 'user', ownerId: '' },
  );
  const precisionOf = useCurrencyPrecision(owner);
  const ownCurrencies = currencies.filter((c) => sameOwner(c, owner));
  const [name, setName] = useState(account?.name ?? '');
  const [type, setType] = useState(account?.type ?? 'checking');
  const [description, setDescription] = useState(account?.description ?? '');
  const [currency, setCurrency] = useState(
    account?.defaultCurrency ??
      ownCurrencies.find((c) => c.code === preferred)?.code ??
      ownCurrencies[0]?.code ??
      '',
  );
  const [hidden, setHidden] = useState(account?.hidden ?? false);
  const [initial, setInitial] = useState<bigint | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const usage = useAccountUsage(id, confirmDelete && account !== null);

  const changeOwner = (next: OwnerRef) => {
    setOwner(next);
    const own = currencies.filter((c) => sameOwner(c, next));
    if (!own.some((c) => c.code === currency)) {
      setCurrency(own.find((c) => c.code === preferred)?.code ?? own[0]?.code ?? '');
    }
  };

  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT('/api/v1/accounts/{id}', {
          params: { path: { id } },
          body: {
            ...(account ? {} : { ownerType: owner.ownerType, ownerId: owner.ownerId }),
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
      {!account && writable.length > 1 && (
        <OwnerSelect owners={writable} value={owner} onChange={changeOwner} />
      )}
      <Field label={t('name')}>
        <Input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <AccountTypeSelect value={type} onChange={setType} owner={owner} label={t('type')} />
      <Field label={t('description')}>
        <Textarea value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <Field label={t('currency')}>
        <CurrencySelect value={currency} owner={owner} onChange={setCurrency} />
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

      {confirmDelete &&
        (usage.data?.transactionCount === 0 ? (
          <p role="status" className="text-sm text-green-700 dark:text-green-400">
            {t('deleteNoTransactions')}
          </p>
        ) : (
          <p role="alert" className="text-sm text-red-600">
            {t('deleteWarning')}
          </p>
        ))}
      <ErrorText message={errorText(save.error ?? remove.error)} />

      <div className="flex gap-2">
        {account &&
          account.capabilities.manage &&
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
          disabled={
            save.isPending ||
            name.trim() === '' ||
            type.trim() === '' ||
            (account !== null && !account.capabilities.write)
          }
        >
          {tc('save')}
        </Button>
      </div>
    </form>
  );
}
