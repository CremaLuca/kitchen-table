'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useState, type FormEvent, type MutableRefObject } from 'react';
import type { LocalDate } from '@kitchen-table/domain';
import { api, newId, unwrap } from '../lib/api';
import { syncConversion, type ConversionField, type ConversionState } from '../lib/conversion';
import { fromZonedInput, inputForDay, todayIn, toZonedInput } from '../lib/datetime';
import { useErrorText } from '../lib/hooks';
import { isOfflineError, queueWrite } from '../lib/offline';
import { formatMoney } from '../lib/money';
import type { PendingTransaction } from '../lib/pending';
import { notify } from '../lib/toast';
import {
  keys,
  useAccounts,
  useCurrencies,
  useInvalidateTransactions,
  useMe,
  useSettings,
} from '../lib/queries';
import type {
  Frequency,
  Scope,
  TransactionInput,
  TransactionType,
} from '../lib/types';
import { cn } from '../lib/utils';
import { AccountSelect } from './account-type-select';
import { AmountInput } from './amount-input';
import { AutocompleteInput, TagInput } from './autocomplete-input';
import { CategoryPicker } from './category-picker';
import { CurrencySelect, sameOwner, useCurrencyPrecision } from './money';
import { ScopeChoice } from './series-scope';
import { Button } from './ui/button';
import { ErrorText, Field, Textarea } from './ui/field';
import { Input, Select } from './ui/input';

const TYPES = ['expense', 'earning', 'transfer', 'conversion'] as const;
const FREQUENCIES: Frequency[] = ['daily', 'weekly', 'monthly', 'yearly'];

export interface FormDefaults {
  date?: LocalDate;
  accountId?: string;
  type?: TransactionType;
}

interface Props {
  transaction?: PendingTransaction | undefined;
  defaults?: FormDefaults | undefined;
  /** Kept current with whether a text-like input differs from its initial value. */
  dirtyRef?: MutableRefObject<boolean> | undefined;
  onDone: () => void;
}

/** Add/edit form for every transaction type; the caller makes sure settings and reference data are loaded. */
export function TransactionForm({ transaction, defaults, dirtyRef, onDone }: Props) {
  const t = useTranslations('transaction');
  const tagsId = useId();
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const client = useQueryClient();
  const invalidate = useInvalidateTransactions();
  const timeZone = useSettings().data?.timezone ?? 'UTC';
  const accounts = useAccounts().data ?? [];
  const currencies = useCurrencies().data ?? [];

  const [id] = useState(() => transaction?.id ?? newId());
  const visible = accounts.filter(
    (a) => (!a.hidden && a.capabilities.write) || a.id === transaction?.accountId,
  );
  // No default: the user picks the account, so a wrong one is never saved by habit.
  const firstAccount = visible.find((a) => a.id === defaults?.accountId);

  const [type, setType] = useState<TransactionType>(
    transaction?.type ?? defaults?.type ?? 'expense',
  );
  const [accountId, setAccountId] = useState(transaction?.accountId ?? firstAccount?.id ?? '');
  const [currency, setCurrency] = useState(
    transaction?.currency ?? firstAccount?.defaultCurrency ?? currencies[0]?.code ?? '',
  );
  const [amount, setAmount] = useState<bigint | null>(
    transaction ? BigInt(transaction.amount) : null,
  );
  const [when, setWhen] = useState(
    transaction
      ? toZonedInput(new Date(transaction.occurredAt), timeZone)
      : inputForDay(defaults?.date ?? todayIn(timeZone), timeZone),
  );
  const [initialWhen] = useState(when);
  const [name, setName] = useState(transaction?.name ?? '');
  const [notes, setNotes] = useState(transaction?.notes ?? '');
  const [tags, setTags] = useState<string[]>(transaction?.tags ?? []);
  const [categoryId, setCategoryId] = useState(transaction?.categoryId ?? '');
  const [destinationAccountId, setDestinationAccountId] = useState(
    transaction?.destinationAccountId ?? '',
  );
  const [fee, setFee] = useState<bigint | null>(transaction?.fee ? BigInt(transaction.fee) : null);
  const [destinationCurrency, setDestinationCurrency] = useState(
    transaction?.destinationCurrency ?? currencies.find((c) => c.code !== currency)?.code ?? '',
  );
  const [conversion, setConversion] = useState<ConversionState>({
    amount: transaction ? BigInt(transaction.amount) : null,
    rate: transaction?.rate ?? '',
    destination: transaction?.destinationAmount ? BigInt(transaction.destinationAmount) : null,
  });
  const [adjustMode, setAdjustMode] = useState<'difference' | 'target'>('difference');
  const [target, setTarget] = useState<bigint | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const inSeries = Boolean(transaction?.repetitionId);
  const [repeatFrequency, setRepeatFrequency] = useState<Frequency | ''>(
    transaction?.repeat?.frequency ?? '',
  );
  const [repeatEvery, setRepeatEvery] = useState(String(transaction?.repeat?.interval ?? 1));
  const [repeatUntil, setRepeatUntil] = useState(transaction?.repeat?.endDate ?? '');
  const [repeatOpen, setRepeatOpen] = useState(Boolean(transaction?.repeat));
  const [askScope, setAskScope] = useState<'save' | 'delete' | null>(null);
  const [feeOpen, setFeeOpen] = useState(Boolean(transaction?.fee && BigInt(transaction.fee) > 0n));
  const me = useMe().data;
  const locale = useLocale();

  const [initial] = useState(() => ({
    amount: amount === null ? '' : String(amount),
    fee: fee === null ? '' : String(fee),
    rate: conversion.rate,
    destination: conversion.destination === null ? '' : String(conversion.destination),
    name,
    notes,
    tags: tags.join('\n'),
  }));
  const dirty =
    (amount === null ? '' : String(amount)) !== initial.amount ||
    target !== null ||
    (fee === null ? '' : String(fee)) !== initial.fee ||
    conversion.rate !== initial.rate ||
    (conversion.destination === null ? '' : String(conversion.destination)) !==
      initial.destination ||
    name !== initial.name ||
    notes !== initial.notes ||
    tags.join('\n') !== initial.tags;
  useEffect(() => {
    if (dirtyRef) dirtyRef.current = dirty;
  }, [dirtyRef, dirty]);

  const owner = accounts.find((a) => a.id === accountId);
  const precisionOf = useCurrencyPrecision(owner);
  const precision = precisionOf(currency);
  const destPrecision = precisionOf(destinationCurrency);

  const edit = (field: ConversionField, next: Partial<ConversionState>) =>
    setConversion((prev) => syncConversion(field, { ...prev, ...next }, precision, destPrecision));

  const changeType = (next: TransactionType) => {
    setType(next);
    if (next === 'conversion') edit('amount', { amount });
  };

  const changeAmount = (v: bigint | null) => {
    setAmount(v);
    if (type === 'conversion') edit('amount', { amount: v });
  };

  const changeCurrency = (code: string, which: 'source' | 'destination') => {
    if (which === 'source') {
      setCurrency(code);
      setConversion((prev) => syncConversion('amount', prev, precisionOf(code), destPrecision));
    } else {
      setDestinationCurrency(code);
      setConversion((prev) => syncConversion('amount', prev, precision, precisionOf(code)));
    }
  };

  const changeAccount = (accountIdNext: string) => {
    setAccountId(accountIdNext);
    const account = accounts.find((a) => a.id === accountIdNext);
    if (!account) return;
    // Categories and currencies belong to the account's owner.
    if (owner && !sameOwner(owner, account)) setCategoryId('');
    changeCurrency(account.defaultCurrency, 'source');
  };

  const valid = (() => {
    if (!accountId || !currency || !when) return false;
    if (repeatFrequency && type !== 'adjustment') {
      if (!/^[1-9]\d{0,3}$/.test(repeatEvery)) return false;
      if (repeatUntil && repeatUntil < when.slice(0, 10)) return false;
    }
    switch (type) {
      case 'expense':
      case 'earning':
        return amount !== null && amount >= 0n;
      case 'transfer':
        return (
          amount !== null &&
          amount > 0n &&
          destinationAccountId !== '' &&
          destinationAccountId !== accountId
        );
      case 'conversion':
        return (
          amount !== null &&
          amount > 0n &&
          destinationCurrency !== '' &&
          destinationCurrency !== currency &&
          conversion.destination !== null &&
          conversion.destination > 0n
        );
      case 'adjustment':
        return adjustMode === 'target' ? target !== null : amount !== null && amount !== 0n;
    }
  })();

  // An untouched date keeps its exact instant: "now" for a new transaction, so balance adjustments
  // see everything entered before; the stored value for an edit, which would lose its seconds.
  const occurredAt = (): string => {
    if (when === initialWhen) {
      if (transaction) return transaction.occurredAt;
      if (!defaults?.date || defaults.date === todayIn(timeZone)) return new Date().toISOString();
    }
    return fromZonedInput(when, timeZone).toISOString();
  };

  const buildInput = (scope?: Scope): TransactionInput => {
    const base = {
      accountId,
      occurredAt: occurredAt(),
      currency,
      name: name.trim() || null,
      notes: notes.trim() || null,
      tags,
      // A transaction only queued on this device has no stored version to be based on.
      ...(transaction && transaction.pending !== 'new' ? { updatedAt: transaction.updatedAt } : {}),
      // A rule edit only makes sense for the whole series or from here on.
      ...(repeatFrequency && type !== 'adjustment' && scope !== 'this'
        ? {
            repeat: {
              frequency: repeatFrequency,
              interval: Number(repeatEvery),
              endDate: repeatUntil || null,
            },
          }
        : {}),
    };
    switch (type) {
      case 'expense':
      case 'earning':
        return { ...base, type, amount: String(amount), categoryId: categoryId || null };
      case 'transfer':
        return {
          ...base,
          type,
          amount: String(amount),
          destinationAccountId,
          ...(fee ? { fee: String(fee) } : {}),
        };
      case 'conversion':
        return {
          ...base,
          type,
          amount: String(amount),
          destinationCurrency,
          destinationAmount: String(conversion.destination),
        };
      case 'adjustment':
        return adjustMode === 'target'
          ? { ...base, type, targetBalance: String(target) }
          : { ...base, type, amount: String(amount) };
    }
  };

  const save = useMutation({
    mutationFn: async (scope?: Scope) => {
      const body = buildInput(scope);
      try {
        await unwrap(
          api.PUT('/api/v1/transactions/{id}', {
            params: { path: { id }, query: scope ? { scope } : {} },
            body,
          }),
        );
        return { queued: false };
      } catch (error) {
        // Without a connection the write waits on this device and is replayed later.
        const userId = client.getQueryData<{ id: string }>(keys.me)?.id;
        if (!userId || !isOfflineError(error)) throw error;
        await queueWrite({
          id,
          userId,
          clientUpdatedAt: new Date().toISOString(),
          ...(scope ? { scope } : {}),
          transaction: body,
        });
        return { queued: true };
      }
    },
    onSuccess: async ({ queued }) => {
      if (queued) notify('offline.queued');
      else await invalidate();
      onDone();
    },
  });

  const remove = useMutation({
    mutationFn: async (scope?: Scope) => {
      try {
        await unwrap(
          api.DELETE('/api/v1/transactions/{id}', {
            params: { path: { id }, query: scope ? { scope } : {} },
          }),
        );
        return { queued: false };
      } catch (error) {
        const userId = client.getQueryData<{ id: string }>(keys.me)?.id;
        if (!userId || !transaction || !isOfflineError(error)) throw error;
        await queueWrite({
          id,
          userId,
          clientUpdatedAt: new Date().toISOString(),
          ...(scope ? { scope } : {}),
          delete: true,
          ...(transaction.pending === 'new' ? {} : { baseUpdatedAt: transaction.updatedAt }),
        });
        return { queued: true };
      }
    },
    onSuccess: async ({ queued }) => {
      if (queued) notify('offline.queued');
      else await invalidate();
      onDone();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    if (inSeries) setAskScope('save');
    else save.mutate(undefined);
  };

  const isAdjustment = type === 'adjustment';
  const money = type === 'expense' || type === 'earning' ? type : null;

  // A transaction only queued on this device has no creation time yet.
  let creation: string | null = null;
  if (transaction && transaction.pending !== 'new') {
    const date = new Intl.DateTimeFormat(locale, {
      timeZone,
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(transaction.createdAt));
    const by = transaction.createdBy;
    creation =
      by && (owner?.ownerType === 'group' || by.id !== me?.id)
        ? t('createdBy', { date, username: by.username })
        : t('created', { date });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      {isAdjustment ? (
        <p className="text-sm font-medium">{t('type.adjustment')}</p>
      ) : (
        <div role="tablist" aria-label={t('type.label')} className="grid grid-cols-4 gap-1">
          {TYPES.map((tp) => (
            <button
              key={tp}
              type="button"
              role="tab"
              aria-selected={type === tp}
              onClick={() => changeType(tp)}
              className={cn(
                'rounded-md border border-border px-1 py-2 text-xs font-medium',
                type === tp &&
                  (tp === 'expense'
                    ? 'border-expense bg-expense text-background'
                    : tp === 'earning'
                      ? 'border-earning bg-earning text-background'
                      : 'border-primary bg-primary text-primary-foreground'),
              )}
            >
              {t(`type.${tp}`)}
            </button>
          ))}
        </div>
      )}

      <Field label={t('date')}>
        <Input
          type="datetime-local"
          required
          tabIndex={-1}
          value={when}
          onChange={(e) => setWhen(e.target.value)}
        />
      </Field>

      <Field label={t('account')}>
        <AccountSelect
          autoFocus
          accounts={visible}
          value={accountId}
          onChange={(e) => changeAccount(e.target.value)}
        />
      </Field>

      {type === 'transfer' && (
        <Field label={t('destinationAccount')}>
          <AccountSelect
            accounts={visible.filter((a) => a.id !== accountId)}
            value={destinationAccountId}
            onChange={(e) => setDestinationAccountId(e.target.value)}
          />
        </Field>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field label={isAdjustment && adjustMode === 'target' ? t('targetBalance') : t('amount')}>
          {isAdjustment && adjustMode === 'target' ? (
            <AmountInput value={target} onChange={setTarget} precision={precision} allowNegative />
          ) : (
            <AmountInput
              value={amount}
              onChange={changeAmount}
              precision={precision}
              allowNegative={isAdjustment}
            />
          )}
        </Field>
        <Field label={t('currency')}>
          <CurrencySelect
            value={currency}
            owner={owner}
            tabIndex={-1}
            onChange={(c) => changeCurrency(c, 'source')}
          />
        </Field>
      </div>

      {isAdjustment && (
        <Field label={t('adjustMode.label')}>
          <Select
            value={adjustMode}
            onChange={(e) => setAdjustMode(e.target.value as 'difference' | 'target')}
          >
            <option value="difference">{t('adjustMode.difference')}</option>
            <option value="target">{t('adjustMode.target')}</option>
          </Select>
        </Field>
      )}

      {type === 'transfer' && (
        <section className="flex flex-col gap-3">
          <button
            type="button"
            aria-expanded={feeOpen}
            aria-controls="transaction-fee"
            onClick={() => setFeeOpen((open) => !open)}
            className="flex items-center gap-1 text-sm font-medium"
          >
            {feeOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            {t('fee')}
            {!feeOpen && fee !== null && fee > 0n && (
              <span className="font-normal text-muted-foreground">
                · {formatMoney(fee, currency, precision, locale)}
              </span>
            )}
          </button>
          <div id="transaction-fee" hidden={!feeOpen}>
            <Field label={t('fee')}>
              <AmountInput value={fee} onChange={setFee} precision={precision} />
            </Field>
          </div>
        </section>
      )}

      {type === 'conversion' && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('destinationAmount')}>
              <AmountInput
                value={conversion.destination}
                precision={destPrecision}
                onChange={(v) => edit('destination', { destination: v })}
              />
            </Field>
            <Field label={t('destinationCurrency')}>
              <CurrencySelect
                value={destinationCurrency}
                owner={owner}
                onChange={(c) => changeCurrency(c, 'destination')}
              />
            </Field>
          </div>
          <Field label={t('rate')}>
            <Input
              inputMode="decimal"
              autoComplete="off"
              value={conversion.rate}
              onChange={(e) => {
                if (/^[\d.,]*$/.test(e.target.value)) edit('rate', { rate: e.target.value });
              }}
            />
          </Field>
        </>
      )}

      {money && (
        <CategoryPicker kind={money} value={categoryId} onChange={setCategoryId} owner={owner} />
      )}

      <Field label={t('name')}>
        <AutocompleteInput kind="name" value={name} onChange={setName} maxLength={200} />
      </Field>
      {/* Not a <label> wrapper: clicking its text would activate the first chip's remove button. */}
      <div className="flex flex-col gap-1 text-sm">
        <label htmlFor={tagsId} className="text-muted-foreground">
          {t('tags')}
        </label>
        <TagInput id={tagsId} value={tags} onChange={setTags} tabIndex={-1} />
      </div>
      <Field label={t('notes')}>
        <Textarea value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} />
      </Field>

      {!isAdjustment && (
        <section className="flex flex-col gap-3">
          <button
            type="button"
            aria-expanded={repeatOpen}
            aria-controls="transaction-repeat"
            tabIndex={-1}
            onClick={() => setRepeatOpen((open) => !open)}
            className="flex items-center gap-1 text-sm font-medium"
          >
            {repeatOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            {t('repeat.label')}
            {!repeatOpen && repeatFrequency && (
              <span className="font-normal text-muted-foreground">· {t(`repeat.${repeatFrequency}`)}</span>
            )}
          </button>
          <div id="transaction-repeat" hidden={!repeatOpen} className="flex flex-col gap-3">
            <Field label={t('repeat.label')}>
              <Select
                value={repeatFrequency}
                onChange={(e) => setRepeatFrequency(e.target.value as Frequency | '')}
              >
                {!inSeries && <option value="">{t('repeat.none')}</option>}
                {FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {t(`repeat.${f}`)}
                  </option>
                ))}
              </Select>
            </Field>
            {repeatFrequency && (
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('repeat.every')}>
                  <Input
                    inputMode="numeric"
                    value={repeatEvery}
                    onChange={(e) => {
                      if (/^\d{0,4}$/.test(e.target.value)) setRepeatEvery(e.target.value);
                    }}
                  />
                </Field>
                <Field label={t('repeat.until')}>
                  <Input
                    type="date"
                    value={repeatUntil}
                    onChange={(e) => setRepeatUntil(e.target.value)}
                  />
                </Field>
              </div>
            )}
          </div>
        </section>
      )}

      <ErrorText message={errorText(save.error ?? remove.error)} />

      {askScope ? (
        <ScopeChoice
          mode={askScope}
          pending={save.isPending || remove.isPending}
          onCancel={() => setAskScope(null)}
          onPick={(scope) => (askScope === 'save' ? save.mutate(scope) : remove.mutate(scope))}
        />
      ) : (
        <div className="flex gap-2">
          {transaction &&
            (inSeries ? (
              <Button variant="outline" onClick={() => setAskScope('delete')}>
                {tc('delete')}
              </Button>
            ) : confirmDelete ? (
              <Button
                variant="outline"
                onClick={() => remove.mutate(undefined)}
                disabled={remove.isPending}
              >
                {t('deleteConfirm')}
              </Button>
            ) : (
              <Button variant="outline" onClick={() => setConfirmDelete(true)}>
                {tc('delete')}
              </Button>
            ))}
          <Button type="submit" className="ml-auto" disabled={!valid || save.isPending}>
            {tc('save')}
          </Button>
        </div>
      )}

      {creation && <p className="text-xs text-muted-foreground">{creation}</p>}
    </form>
  );
}
