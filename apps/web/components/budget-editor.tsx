'use client';

import { useMutation } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { api, unwrap } from '../lib/api';
import { useErrorText } from '../lib/hooks';
import { useAccounts, useCategories, useCurrencies, useInvalidateData } from '../lib/queries';
import type { Budget, Owner } from '../lib/types';
import { AmountInput } from './amount-input';
import { CurrencySelect, sameOwner, useCurrencyPrecision } from './money';
import { Button } from './ui/button';
import { ErrorText, Field } from './ui/field';
import { Select } from './ui/input';
import { Sheet } from './ui/sheet';

interface Item {
  key: number;
  /** '' = the global budget. */
  categoryId: string;
  currency: string;
  amount: bigint | null;
}

let nextKey = 1;

export function BudgetEditor({
  open,
  onOpenChange,
  budget,
  owner,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  budget: Budget | null;
  owner: Owner;
}) {
  const t = useTranslations('budget');
  const tc = useTranslations('common');
  const ready = [useAccounts(), useCategories(), useCurrencies()].every((q) => q.data);
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t('editorTitle')}>
      {open &&
        (ready ? (
          <EditorForm budget={budget} owner={owner} onDone={() => onOpenChange(false)} />
        ) : (
          <p className="text-sm text-muted-foreground">{tc('loading')}</p>
        ))}
    </Sheet>
  );
}

function EditorForm({
  budget,
  owner,
  onDone,
}: {
  budget: Budget | null;
  owner: Owner;
  onDone: () => void;
}) {
  const t = useTranslations('budget');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const invalidate = useInvalidateData();
  const ownerRef = { ownerType: owner.ownerType, ownerId: owner.ownerId };
  const accounts = (useAccounts().data ?? []).filter((a) => !a.hidden && sameOwner(a, owner));
  const categories = (useCategories().data ?? []).filter(
    (c) => c.kind === 'expense' && !c.system && sameOwner(c, owner),
  );
  const currencies = (useCurrencies().data ?? []).filter((c) => sameOwner(c, owner));
  const precisionOf = useCurrencyPrecision(owner);

  const defaultCurrency = accounts[0]?.defaultCurrency ?? currencies[0]?.code ?? '';
  const [periodicity, setPeriodicity] = useState<'monthly' | 'yearly'>(
    budget?.periodicity ?? 'monthly',
  );
  const [accountIds, setAccountIds] = useState<string[] | null>(budget?.accountIds ?? null);
  const [items, setItems] = useState<Item[]>(
    budget?.items.map((i) => ({
      key: nextKey++,
      categoryId: i.categoryId ?? '',
      currency: i.currency,
      amount: BigInt(i.amount),
    })) ?? [{ key: nextKey++, categoryId: '', currency: defaultCurrency, amount: null }],
  );

  const labelOf = (id: string) => {
    const c = categories.find((x) => x.id === id);
    const parent = c?.parentId ? categories.find((x) => x.id === c.parentId) : null;
    return parent ? `${parent.name} / ${c?.name}` : (c?.name ?? '');
  };
  const sorted = [...categories].sort((a, b) => labelOf(a.id).localeCompare(labelOf(b.id)));

  const patch = (key: number, next: Partial<Item>) =>
    setItems((prev) => prev.map((i) => (i.key === key ? { ...i, ...next } : i)));

  const complete = items.filter((i) => i.amount !== null && i.amount > 0n);

  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT('/api/v1/budget', {
          params: { query: ownerRef },
          body: {
            periodicity,
            accountIds,
            items: complete.map((i) => ({
              categoryId: i.categoryId || null,
              currency: i.currency,
              amount: String(i.amount),
            })),
            ...(budget ? { updatedAt: budget.updatedAt } : {}),
          },
        }),
      ),
    onSuccess: async () => {
      await invalidate();
      onDone();
    },
  });

  const remove = useMutation({
    mutationFn: () => unwrap(api.DELETE('/api/v1/budget', { params: { query: ownerRef } })),
    onSuccess: async () => {
      await invalidate();
      onDone();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  const toggleAccount = (id: string) => {
    const current = accountIds ?? accounts.map((a) => a.id);
    const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
    setAccountIds(next);
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <Field label={t('period')}>
        <Select
          value={periodicity}
          onChange={(e) => setPeriodicity(e.target.value as 'monthly' | 'yearly')}
        >
          <option value="monthly">{t('monthly')}</option>
          <option value="yearly">{t('yearly')}</option>
        </Select>
      </Field>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm text-muted-foreground">{t('items')}</legend>
        {items.map((item) => (
          <div
            key={item.key}
            className="grid grid-cols-[1fr_auto] gap-2 rounded-md border border-border p-2"
          >
            <Select
              aria-label={t('category')}
              value={item.categoryId}
              onChange={(e) => patch(item.key, { categoryId: e.target.value })}
            >
              <option value="">{t('total')}</option>
              {sorted.map((c) => (
                <option key={c.id} value={c.id}>
                  {labelOf(c.id)}
                </option>
              ))}
            </Select>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('removeItem')}
              onClick={() => setItems((prev) => prev.filter((i) => i.key !== item.key))}
            >
              <Trash2 className="size-4" />
            </Button>
            <AmountInput
              aria-label={t('amount')}
              value={item.amount}
              precision={precisionOf(item.currency)}
              onChange={(amount) => patch(item.key, { amount })}
            />
            <CurrencySelect
              aria-label={t('currency')}
              value={item.currency}
              owner={owner}
              onChange={(currency) => patch(item.key, { currency })}
            />
          </div>
        ))}
        <Button
          variant="outline"
          onClick={() =>
            setItems((prev) => [
              ...prev,
              { key: nextKey++, categoryId: '', currency: defaultCurrency, amount: null },
            ])
          }
        >
          <Plus className="size-4" />
          {t('addItem')}
        </Button>
      </fieldset>

      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm text-muted-foreground">{t('accounts')}</legend>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={accountIds === null}
            onChange={(e) => setAccountIds(e.target.checked ? null : accounts.map((a) => a.id))}
          />
          {t('allAccounts')}
        </label>
        {accountIds !== null &&
          accounts.map((a) => (
            <label key={a.id} className="ml-4 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={accountIds.includes(a.id)}
                onChange={() => toggleAccount(a.id)}
              />
              {a.name}
            </label>
          ))}
      </fieldset>

      <ErrorText message={errorText(save.error ?? remove.error)} />

      <div className="flex gap-2">
        {budget && owner.capabilities.manage && (
          <Button variant="outline" onClick={() => remove.mutate()} disabled={remove.isPending}>
            {t('delete')}
          </Button>
        )}
        <Button
          type="submit"
          className="ml-auto"
          disabled={save.isPending || complete.length === 0}
        >
          {tc('save')}
        </Button>
      </div>
    </form>
  );
}
