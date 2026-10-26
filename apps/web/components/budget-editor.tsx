'use client';

import { useMutation } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { api, unwrap } from '../lib/api';
import { useErrorText } from '../lib/hooks';
import { formatMoney } from '../lib/money';
import { useAccounts, useCategories, useCurrencies, useInvalidateData } from '../lib/queries';
import type { Budget, Owner } from '../lib/types';
import { AmountInput } from './amount-input';
import { CurrencySelect, sameOwner, useCurrencyPrecision } from './money';
import { Button } from './ui/button';
import { ErrorText, Field } from './ui/field';
import { Select } from './ui/input';
import { Sheet } from './ui/sheet';

interface SubItem {
  key: number;
  categoryId: string;
  amount: bigint | null;
}

interface Item {
  key: number;
  /** '' = the global budget. */
  categoryId: string;
  currency: string;
  amount: bigint | null;
  /** Sub-category limits; they share the parent's currency. */
  subs: SubItem[];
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
  const te = useTranslations('errors');
  const locale = useLocale();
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
  const [items, setItems] = useState<Item[]>(() => {
    const saved = budget?.items ?? [];
    const tops = saved.filter((i) => !categories.find((c) => c.id === i.categoryId)?.parentId);
    if (tops.length === 0)
      return [
        { key: nextKey++, categoryId: '', currency: defaultCurrency, amount: null, subs: [] },
      ];
    return tops.map((i) => ({
      key: nextKey++,
      categoryId: i.categoryId ?? '',
      currency: i.currency,
      amount: BigInt(i.amount),
      subs: saved
        .filter(
          (s) =>
            s.currency === i.currency &&
            i.categoryId !== null &&
            categories.find((c) => c.id === s.categoryId)?.parentId === i.categoryId,
        )
        .map((s) => ({ key: nextKey++, categoryId: s.categoryId ?? '', amount: BigInt(s.amount) })),
    }));
  });
  const [clientError, setClientError] = useState<string | null>(null);

  const nameOf = (id: string) => categories.find((x) => x.id === id)?.name ?? '';
  const parents = categories
    .filter((c) => !c.parentId)
    .sort((a, b) => a.name.localeCompare(b.name));
  const childrenOf = (id: string) =>
    categories.filter((c) => c.parentId === id).sort((a, b) => a.name.localeCompare(b.name));

  const patch = (key: number, next: Partial<Item>) =>
    setItems((prev) => prev.map((i) => (i.key === key ? { ...i, ...next } : i)));
  const patchSub = (key: number, subKey: number, next: Partial<SubItem>) =>
    setItems((prev) =>
      prev.map((i) =>
        i.key === key
          ? { ...i, subs: i.subs.map((s) => (s.key === subKey ? { ...s, ...next } : s)) }
          : i,
      ),
    );

  const positive = (a: bigint | null): a is bigint => a !== null && a > 0n;
  const complete = items.filter((i) => positive(i.amount));
  const payloadItems = complete.flatMap((i) => [
    { categoryId: i.categoryId || null, currency: i.currency, amount: i.amount as bigint },
    ...i.subs
      .filter((s) => s.categoryId && positive(s.amount))
      .map((s) => ({ categoryId: s.categoryId, currency: i.currency, amount: s.amount as bigint })),
  ]);

  /** Same rules as the server, so the message can name the category without a round trip. */
  const check = (): string | null => {
    for (const i of items) {
      const subs = i.subs.filter((s) => s.categoryId && positive(s.amount));
      if (subs.length === 0) continue;
      if (!positive(i.amount))
        return te('codes.budget_parent_missing', { category: nameOf(i.categoryId) });
      const sum = subs.reduce((total, s) => total + (s.amount as bigint), 0n);
      if (sum > i.amount) {
        const fmt = (v: bigint) => formatMoney(v, i.currency, precisionOf(i.currency), locale);
        return te('codes.budget_children_exceed_parent', {
          category: nameOf(i.categoryId),
          sum: fmt(sum),
          limit: fmt(i.amount),
        });
      }
    }
    return null;
  };

  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT('/api/v1/budget', {
          params: { query: ownerRef },
          body: {
            periodicity,
            accountIds,
            items: payloadItems.map((i) => ({
              categoryId: i.categoryId,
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
    const problem = check();
    setClientError(problem);
    if (!problem) save.mutate();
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
        {items.map((item) => {
          const taken = (id: string) =>
            items.some(
              (o) => o.key !== item.key && o.currency === item.currency && o.categoryId === id,
            );
          const subOptions = childrenOf(item.categoryId);
          return (
            <div key={item.key} className="flex flex-col gap-2">
              <div className="grid grid-cols-[1fr_auto] gap-2 rounded-md border border-border p-2">
                <Select
                  aria-label={t('category')}
                  value={item.categoryId}
                  onChange={(e) => patch(item.key, { categoryId: e.target.value, subs: [] })}
                >
                  {!taken('') && <option value="">{t('total')}</option>}
                  {parents
                    .filter((c) => c.id === item.categoryId || !taken(c.id))
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </Select>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('removeItem')}
                  onClick={() => setItems((prev) => prev.filter((i) => i.key !== item.key))}
                >
                  <X className="size-4" />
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
                {item.categoryId !== '' && subOptions.length > 0 && (
                  <Button
                    variant="outline"
                    className="col-span-2"
                    disabled={item.subs.length >= subOptions.length}
                    onClick={() =>
                      patch(item.key, {
                        subs: [
                          ...item.subs,
                          {
                            key: nextKey++,
                            categoryId:
                              subOptions.find((c) => !item.subs.some((s) => s.categoryId === c.id))
                                ?.id ?? '',
                            amount: null,
                          },
                        ],
                      })
                    }
                  >
                    <Plus className="size-4" />
                    {t('addSubItem')}
                  </Button>
                )}
              </div>
              {item.subs.map((sub) => (
                <div
                  key={sub.key}
                  className="ml-6 grid grid-cols-[1fr_auto] gap-2 rounded-md border border-border p-2"
                >
                  <Select
                    aria-label={t('subCategory')}
                    value={sub.categoryId}
                    onChange={(e) => patchSub(item.key, sub.key, { categoryId: e.target.value })}
                  >
                    {subOptions
                      .filter(
                        (c) =>
                          c.id === sub.categoryId || !item.subs.some((s) => s.categoryId === c.id),
                      )
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </Select>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('removeItem')}
                    onClick={() =>
                      patch(item.key, { subs: item.subs.filter((s) => s.key !== sub.key) })
                    }
                  >
                    <X className="size-4" />
                  </Button>
                  <AmountInput
                    aria-label={t('amount')}
                    value={sub.amount}
                    precision={precisionOf(item.currency)}
                    onChange={(amount) => patchSub(item.key, sub.key, { amount })}
                  />
                </div>
              ))}
            </div>
          );
        })}
        <Button
          variant="outline"
          onClick={() =>
            setItems((prev) => [
              ...prev,
              {
                key: nextKey++,
                categoryId: '',
                currency: defaultCurrency,
                amount: null,
                subs: [],
              },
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

      <ErrorText message={clientError ?? errorText(save.error ?? remove.error)} />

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
