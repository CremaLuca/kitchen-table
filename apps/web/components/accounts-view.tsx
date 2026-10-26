'use client';

import { EyeOff, Plus, SlidersHorizontal } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { addDays } from '@kitchen-table/domain';
import { todayIn } from '../lib/datetime';
import { ownerKey, useOwnerFilter } from '../lib/owner-filter-context';
import { useAccounts, useBalances, useSettings } from '../lib/queries';
import type { Account } from '../lib/types';
import { AccountSheet } from './account-sheet';
import { useAccountTypeLabel } from './account-type-select';
import { Money } from './money';
import { useTransactionEditor } from './transaction-editor';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { QueryError } from './query-error';

export function AccountsView() {
  const timeZone = useSettings().data?.timezone;
  if (!timeZone) return null;
  return <Loaded timeZone={timeZone} />;
}

function Loaded({ timeZone }: { timeZone: string }) {
  const t = useTranslations('accounts');
  const today = todayIn(timeZone);
  const [asOf, setAsOf] = useState(() => addDays(today, 30));
  const [editing, setEditing] = useState<{ account: Account | null } | null>(null);
  const openEditor = useTransactionEditor();
  const { selected } = useOwnerFilter();
  const accountsQuery = useAccounts();
  const accounts = (accountsQuery.data ?? []).filter(
    (a) => selected === null || selected.includes(ownerKey(a)),
  );
  const { data: balances, error: balancesError, refetch: refetchBalances } = useBalances(asOf);
  const loadError = accountsQuery.error ?? balancesError;

  const labelOf = useAccountTypeLabel();
  const byType = new Map<string, Account[]>();
  for (const a of accounts) byType.set(a.type, [...(byType.get(a.type) ?? []), a]);
  const types = [...byType.keys()].sort((a, b) => labelOf(a).localeCompare(labelOf(b)));
  const balanceOf = (id: string) =>
    balances?.accounts.find((b) => b.accountId === id)?.balances ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 text-sm">
            {t('projectedOn')}
            <Input
              type="date"
              value={asOf}
              onChange={(e) => e.target.value && setAsOf(e.target.value)}
              className="w-auto"
            />
          </label>
          <Button onClick={() => setEditing({ account: null })}>
            <Plus className="size-4" />
            {t('add')}
          </Button>
        </div>
      </div>

      {loadError && (
        <QueryError
          error={loadError}
          onRetry={() => {
            void accountsQuery.refetch();
            void refetchBalances();
          }}
        />
      )}

      {balances && (
        <section aria-label={t('netWorth')} className="rounded-lg border border-border p-3">
          <h2 className="mb-1 text-sm font-semibold">{t('netWorth')}</h2>
          {balances.netWorth.length === 0 && <p className="text-sm text-muted-foreground">—</p>}
          {balances.netWorth.map((b) => (
            <BalanceLine key={`${b.currency}|${b.precision ?? ''}`} b={b} />
          ))}
        </section>
      )}

      {accounts.length === 0 && <p className="text-sm text-muted-foreground">{t('empty')}</p>}

      {types.map((type) => (
        <section key={type} aria-label={labelOf(type)} className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold text-muted-foreground">{labelOf(type)}</h2>
          {byType.get(type)!.map((a) => (
            <article
              key={a.id}
              aria-label={a.name}
              className="flex flex-col gap-1 rounded-lg border border-border p-3"
            >
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="flex flex-1 items-center gap-2 text-left font-medium"
                  onClick={() => setEditing({ account: a })}
                >
                  {a.name}
                  {a.hidden && (
                    <EyeOff className="size-4 text-muted-foreground" aria-label={t('hidden')} />
                  )}
                </button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('adjust')}
                  title={t('adjust')}
                  onClick={() => openEditor({ defaults: { type: 'adjustment', accountId: a.id } })}
                >
                  <SlidersHorizontal className="size-4" />
                </Button>
              </div>
              {balanceOf(a.id).map((b) => (
                <BalanceLine key={`${b.currency}|${b.precision ?? ''}`} b={b} />
              ))}
            </article>
          ))}
        </section>
      ))}

      <AccountSheet
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        account={editing?.account ?? null}
      />
    </div>
  );
}

// Same red as an over-budget bar.
const negative = (amount: string) => (amount.startsWith('-') ? 'text-red-500' : undefined);

function BalanceLine({
  b,
}: {
  b: { currency: string; precision?: number | undefined; current: string; projected: string };
}) {
  const t = useTranslations('accounts');
  return (
    <div className="flex items-baseline justify-between gap-2 text-sm">
      <span>
        <span className="text-xs text-muted-foreground">{t('current')} </span>
        <Money
          amount={b.current}
          currency={b.currency}
          precision={b.precision}
          className={negative(b.current)}
        />
      </span>
      <span>
        <span className="text-xs text-muted-foreground">{t('projected')} </span>
        <Money
          amount={b.projected}
          currency={b.currency}
          precision={b.precision}
          className={negative(b.projected)}
        />
      </span>
    </div>
  );
}
