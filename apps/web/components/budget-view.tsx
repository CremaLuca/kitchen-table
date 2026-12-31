'use client';

import { budgetPeriod } from '@kitchen-table/domain';
import { ChevronDown, ChevronLeft, ChevronRight, Pencil } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { monthOf } from '../lib/calendar';
import { todayIn } from '../lib/datetime';
import { useBudget, useBudgetStatus, useCategories, useSettings } from '../lib/queries';
import type { BudgetStatus, Owner } from '../lib/types';
import { BudgetBar } from './budget-bar';
import { BudgetEditor } from './budget-editor';
import { Money } from './money';
import { MonthPicker } from './month-picker';
import { OwnerSelect, useOwnerChoice } from './owner-select';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { QueryError } from './query-error';

type Row = BudgetStatus['rows'][number];

export function BudgetView() {
  const { owners, current, choose } = useOwnerChoice();
  if (!current) return null;
  return (
    <Loaded
      key={`${current.ownerType}:${current.ownerId}`}
      owner={current}
      switcher={
        owners.length > 1 ? <OwnerSelect owners={owners} value={current} onChange={choose} /> : null
      }
    />
  );
}

function Loaded({ owner, switcher }: { owner: Owner; switcher: ReactNode }) {
  const t = useTranslations('budget');
  const locale = useLocale();
  const timeZone = useSettings().data?.timezone;
  const budget = useBudget(owner);
  const yearly = budget.data?.periodicity === 'yearly';
  // Month `YYYY-MM` or year `YYYY` the user picked; unset means the current period.
  const [picked, setPicked] = useState<string | null>(null);
  const today = timeZone ? todayIn(timeZone) : '';
  const period = picked ?? (yearly ? today.slice(0, 4) : monthOf(today));
  // The API ignores spending after this date: today for the running period, else the whole period.
  const span = yearly ? 4 : 7;
  const asOf =
    !today || period.slice(0, span) === today.slice(0, span)
      ? today
      : budgetPeriod(
          yearly ? 'yearly' : 'monthly',
          yearly ? `${period.slice(0, 4)}-01-01` : `${period.slice(0, 7)}-01`,
        ).end;
  const status = useBudgetStatus(asOf, !!timeZone && !!budget.data, owner);
  const categories = useCategories().data ?? [];
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const nameOf = (id: string | null) =>
    id === null ? t('total') : (categories.find((c) => c.id === id)?.name ?? '');

  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const rows = status.data?.rows ?? [];
  const currencies = [...new Set(rows.map((r) => r.currency))].sort();
  const date = (d: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(`${d}T00:00:00Z`),
    );

  return (
    <div className="flex flex-col gap-4">
      {switcher}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">{t('title')}</h1>
          {status.data && (
            <p className="text-xs text-muted-foreground">
              {t(status.data.periodicity)} · {date(status.data.periodStart)} –{' '}
              {date(status.data.periodEnd)}
            </p>
          )}
        </div>
        {!budget.isLoading && owner.capabilities.write && (
          <Button variant="outline" onClick={() => setEditing(true)}>
            <Pencil className="size-4" />
            {budget.data ? t('edit') : t('create')}
          </Button>
        )}
      </div>

      {budget.data === null && <p className="text-sm text-muted-foreground">{t('none')}</p>}
      {budget.data && today && <PeriodPicker yearly={yearly} value={period} onChange={setPicked} />}
      {(budget.error ?? status.error) && (
        <QueryError
          error={budget.error ?? status.error}
          onRetry={() => {
            void budget.refetch();
            void status.refetch();
          }}
        />
      )}

      {currencies.map((currency) => {
        const own = rows.filter((r) => r.currency === currency);
        const top = own.filter((r) => r.parentId === null);
        return (
          <section key={currency} aria-label={currency} className="flex flex-col gap-3">
            {currencies.length > 1 && <h2 className="text-sm font-semibold">{currency}</h2>}
            {top.map((row) => {
              const children = own.filter(
                (r) => row.categoryId !== null && r.parentId === row.categoryId,
              );
              const key = `${row.categoryId}|${currency}`;
              const open = expanded.has(key);
              return (
                <div key={key} className="flex flex-col gap-2">
                  <BudgetRow
                    row={row}
                    name={nameOf(row.categoryId)}
                    {...(children.length > 0
                      ? { expanded: open, onToggle: () => toggle(key) }
                      : {})}
                  />
                  {open && children.length > 0 && (
                    <div className="ml-6 flex flex-col gap-2">
                      {children.map((child) => (
                        <BudgetRow
                          key={child.categoryId}
                          row={child}
                          name={nameOf(child.categoryId)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        );
      })}

      <BudgetEditor
        open={editing}
        onOpenChange={setEditing}
        budget={budget.data ?? null}
        owner={owner}
      />
    </div>
  );
}

function BudgetRow({
  row,
  name,
  expanded,
  onToggle,
}: {
  row: Row;
  name: string;
  expanded?: boolean;
  onToggle?: () => void;
}) {
  const t = useTranslations('budget');
  const remaining = BigInt(row.remaining);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="flex items-center gap-1 font-medium">
          {onToggle && (
            <button
              type="button"
              aria-expanded={expanded}
              aria-label={name}
              onClick={onToggle}
              className="rounded p-0.5 hover:bg-muted"
            >
              {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            </button>
          )}
          {name}
        </span>
        <span className="text-xs text-muted-foreground">
          <Money amount={row.spent} currency={row.currency} /> /{' '}
          <Money amount={row.budget} currency={row.currency} />
        </span>
      </div>
      <BudgetBar fill={row.fill} status={row.status} label={name} />
      {remaining < 0n ? (
        <p className="text-xs font-medium text-expense">
          {t('exceeded')}: <Money amount={-remaining} currency={row.currency} />
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          {t('remaining')}: <Money amount={row.remaining} currency={row.currency} />
        </p>
      )}
    </div>
  );
}

function PeriodPicker({
  yearly,
  value,
  onChange,
}: {
  yearly: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('budget');
  if (!yearly) return <MonthPicker month={value} onChange={onChange} />;
  const year = Number(value);
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon"
        aria-label={t('previousYear')}
        onClick={() => onChange(String(year - 1))}
      >
        <ChevronLeft className="size-5" />
      </Button>
      <h2 className="flex-1 text-center text-lg font-semibold">{year}</h2>
      <Input
        type="number"
        aria-label={t('pickYear')}
        min={1900}
        max={9999}
        value={year}
        onChange={(e) => /^\d{4}$/.test(e.target.value) && onChange(e.target.value)}
        className="w-28"
      />
      <Button
        variant="ghost"
        size="icon"
        aria-label={t('nextYear')}
        onClick={() => onChange(String(year + 1))}
      >
        <ChevronRight className="size-5" />
      </Button>
    </div>
  );
}
