'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useState, type FormEvent, type MutableRefObject } from 'react';
import type { LocalDate } from '@kitchen-table/domain';
import { newId } from '../lib/api';
import { syncConversion, type ConversionField, type ConversionState } from '../lib/conversion';
import { fromZonedInput, inputForDay, todayIn, toZonedInput } from '../lib/datetime';
import { useErrorText } from '../lib/hooks';
import { formatMoney } from '../lib/money';
import type { PendingTransaction } from '../lib/pending';
import { useAccounts, useCurrencies, useMe, useSettings } from '../lib/queries';
import {
  buildTransactionInput,
  isValidDraft,
  type TransactionDraft,
} from '../lib/transaction-input';
import type { TransactionType } from '../lib/types';
import { useTransactionWrites } from '../lib/use-transaction-writes';
import { AccountSelect } from './account-type-select';
import { AmountInput } from './amount-input';
import { AutocompleteInput, TagInput } from './autocomplete-input';
import { CategoryPicker } from './category-picker';
import { ConversionFields } from './conversion-fields';
import { CurrencySelect, sameOwner, useCurrencyPrecision } from './money';
import { RepeatFields, type RepeatValue } from './repeat-fields';
import { ScopeChoice } from './series-scope';
import { TransactionTypeTabs } from './transaction-type-tabs';
import { Button } from './ui/button';
import { Disclosure } from './ui/disclosure';
import { ErrorText, Field, Textarea } from './ui/field';
import { Input, Select } from './ui/input';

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
  const [repeat, setRepeat] = useState<RepeatValue>(() => ({
    frequency: transaction?.repeat?.frequency ?? '',
    every: String(transaction?.repeat?.interval ?? 1),
    until: transaction?.repeat?.endDate ?? '',
  }));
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

  const draft: TransactionDraft = {
    type,
    accountId,
    currency,
    amount,
    when,
    name,
    notes,
    tags,
    categoryId,
    destinationAccountId,
    fee,
    destinationCurrency,
    destinationAmount: conversion.destination,
    adjustMode,
    target,
    repeatFrequency: repeat.frequency,
    repeatEvery: repeat.every,
    repeatUntil: repeat.until,
  };
  const valid = isValidDraft(draft);

  // An untouched date keeps its exact instant: "now" for a new transaction, so balance adjustments
  // see everything entered before; the stored value for an edit, which would lose its seconds.
  const occurredAt = (): string => {
    if (when === initialWhen) {
      if (transaction) return transaction.occurredAt;
      if (!defaults?.date || defaults.date === todayIn(timeZone)) return new Date().toISOString();
    }
    return fromZonedInput(when, timeZone).toISOString();
  };

  const { save, remove } = useTransactionWrites({
    id,
    transaction,
    onDone,
    buildInput: (scope) =>
      buildTransactionInput(draft, {
        occurredAt: occurredAt(),
        // A transaction only queued on this device has no stored version to be based on.
        updatedAt: transaction && transaction.pending !== 'new' ? transaction.updatedAt : undefined,
        scope,
      }),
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
        <TransactionTypeTabs value={type} onChange={changeType} />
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
        <Disclosure
          id="transaction-fee"
          label={t('fee')}
          summary={fee !== null && fee > 0n ? formatMoney(fee, currency, precision, locale) : null}
          open={feeOpen}
          onToggle={() => setFeeOpen((open) => !open)}
        >
          <Field label={t('fee')}>
            <AmountInput value={fee} onChange={setFee} precision={precision} />
          </Field>
        </Disclosure>
      )}

      {type === 'conversion' && (
        <ConversionFields
          conversion={conversion}
          currency={destinationCurrency}
          precision={destPrecision}
          owner={owner}
          onEdit={edit}
          onCurrencyChange={(c) => changeCurrency(c, 'destination')}
        />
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

      {!isAdjustment && <RepeatFields value={repeat} onChange={setRepeat} inSeries={inSeries} />}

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
