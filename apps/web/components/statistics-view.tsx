'use client';

import { formatAmount } from '@kitchen-table/domain';
import { useLocale, useTranslations } from 'next-intl';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { todayIn } from '../lib/datetime';
import { presetRange, RANGE_PRESETS, type DateRange, type RangePreset } from '../lib/ranges';
import {
  useAccounts,
  useBalances,
  useCategories,
  useCurrencies,
  useSettings,
  useStatistics,
} from '../lib/queries';
import type { Statistics } from '../lib/types';
import { cn } from '../lib/utils';
import { CategoryTransactionsSheet, type CategoryTarget } from './category-transactions-sheet';
import { CurrencySelect, Money, useCurrencyPrecision } from './money';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { QueryError } from './query-error';

const PALETTE = [
  '#2563eb',
  '#f59e0b',
  '#10b981',
  '#8b5cf6',
  '#ec4899',
  '#14b8a6',
  '#f97316',
  '#64748b',
  '#84cc16',
  '#06b6d4',
];

type Group = Statistics['expenses'][number];

export function StatisticsView() {
  const t = useTranslations('statistics');
  const settings = useSettings().data;
  const accounts = useAccounts().data;
  const currencies = useCurrencies().data;
  if (!settings || !accounts || !currencies) return null;
  return (
    <Loaded
      timeZone={settings.timezone}
      firstWeekday={settings.firstWeekday}
      initialCurrency={accounts[0]?.defaultCurrency ?? currencies[0]?.code ?? ''}
      accountCurrencies={accounts.map((a) => a.defaultCurrency)}
      title={t('title')}
    />
  );
}

function Loaded({
  timeZone,
  firstWeekday,
  initialCurrency,
  accountCurrencies,
  title,
}: {
  timeZone: string;
  firstWeekday: number;
  initialCurrency: string;
  accountCurrencies: string[];
  title: string;
}) {
  const t = useTranslations('statistics');
  const today = todayIn(timeZone);
  const [currency, setCurrency] = useState(initialCurrency);
  const balances = useBalances(today).data;
  const used = [
    ...new Set([
      ...accountCurrencies,
      ...(balances?.accounts.flatMap((a) => a.balances.map((b) => b.currency)) ?? []),
    ]),
  ].sort();
  const [preset, setPreset] = useState<RangePreset | null>('thisMonth');
  const [range, setRange] = useState<DateRange>(() =>
    presetRange('thisMonth', today, firstWeekday),
  );
  const { data, error, refetch } = useStatistics(currency, range.from, range.to);
  const [target, setTarget] = useState<CategoryTarget | null>(null);

  const pick = (p: RangePreset) => {
    setPreset(p);
    setRange(presetRange(p, today, firstWeekday));
  };

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{title}</h1>
      <div className="flex flex-wrap items-center gap-2">
        {used.length > 1 && (
          <CurrencySelect
            aria-label={t('currency')}
            value={currency}
            onChange={setCurrency}
            only={used}
            className="w-auto"
          />
        )}
        <Input
          type="date"
          aria-label={t('from')}
          value={range.from}
          max={range.to}
          onChange={(e) => {
            if (!e.target.value) return;
            setPreset(null);
            setRange({ ...range, from: e.target.value });
          }}
          className="w-auto"
        />
        <Input
          type="date"
          aria-label={t('to')}
          value={range.to}
          min={range.from}
          onChange={(e) => {
            if (!e.target.value) return;
            setPreset(null);
            setRange({ ...range, to: e.target.value });
          }}
          className="w-auto"
        />
      </div>
      <div className="flex flex-wrap gap-1">
        {RANGE_PRESETS.map((p) => (
          <Button
            key={p}
            variant="outline"
            aria-pressed={preset === p}
            className={cn('h-8 px-3 text-xs', preset === p && 'border-primary text-primary')}
            onClick={() => pick(p)}
          >
            {t(`presets.${p}`)}
          </Button>
        ))}
      </div>
      {error && <QueryError error={error} onRetry={() => void refetch()} />}
      {data && (
        <div className="grid gap-6 md:grid-cols-2">
          <CategoryPie
            title={t('expenses')}
            kind="expense"
            groups={data.expenses}
            currency={currency}
            precision={data.precision}
            onSelect={setTarget}
          />
          <CategoryPie
            title={t('earnings')}
            kind="earning"
            groups={data.earnings}
            currency={currency}
            precision={data.precision}
            onSelect={setTarget}
          />
        </div>
      )}
      <CategoryTransactionsSheet
        target={target}
        currency={currency}
        from={range.from}
        to={range.to}
        onClose={() => setTarget(null)}
      />
    </div>
  );
}

function CategoryPie({
  title,
  kind,
  groups,
  currency,
  precision: given,
  onSelect,
}: {
  title: string;
  kind: CategoryTarget['kind'];
  groups: Group[];
  currency: string;
  precision?: number | undefined;
  onSelect: (target: CategoryTarget) => void;
}) {
  const t = useTranslations('statistics');
  const locale = useLocale();
  const categories = useCategories().data ?? [];
  const known = useCurrencyPrecision()(currency);
  const precision = given ?? known;
  const [open, setOpen] = useState<string | null>(null);

  const nameOf = (id: string | null) =>
    id === null ? t('uncategorized') : (categories.find((c) => c.id === id)?.name ?? '');
  const major = (minor: string) => Number(formatAmount(BigInt(minor), precision));
  const sum = groups.reduce((s, g) => s + BigInt(g.total), 0n);
  const slices = groups.map((g, i) => ({
    key: g.categoryId ?? 'none',
    name: nameOf(g.categoryId),
    value: major(g.total),
    color: PALETTE[i % PALETTE.length]!,
    group: g,
  }));
  const percent = (minor: string) =>
    sum === 0n
      ? '0%'
      : new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(
          Number((BigInt(minor) * 10_000n) / sum) / 10_000,
        );

  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{title}</h2>
        <Money amount={sum} currency={currency} precision={given} tone={kind} className="font-semibold" />
      </div>
      {slices.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <>
          <div className="h-56" aria-hidden>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart accessibilityLayer={false}>
                <Pie
                  data={slices}
                  dataKey="value"
                  nameKey="name"
                  innerRadius="50%"
                  rootTabIndex={-1}
                  isAnimationActive={false}
                >
                  {slices.map((s) => (
                    <Cell key={s.key} fill={s.color} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <ul className="flex flex-col">
            {slices.map((s) => (
              <li key={s.key}>
                <div className="flex items-center">
                  {s.group.children.length > 0 ? (
                    <button
                      type="button"
                      aria-expanded={open === s.key}
                      aria-label={t('expand', { name: s.name })}
                      onClick={() => setOpen(open === s.key ? null : s.key)}
                      className="rounded p-1 hover:bg-muted"
                    >
                      {open === s.key ? (
                        <ChevronDown className="size-4" />
                      ) : (
                        <ChevronRight className="size-4" />
                      )}
                    </button>
                  ) : (
                    <span className="size-6" />
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      onSelect({ name: s.name, kind, categoryId: s.group.categoryId })
                    }
                    className="flex flex-1 items-center gap-2 rounded px-1 py-1 text-sm hover:bg-muted"
                  >
                    <span className="size-3 rounded-full" style={{ background: s.color }} />
                    <span className="flex-1 text-left">{s.name}</span>
                    <span className="text-xs text-muted-foreground">{percent(s.group.total)}</span>
                    <Money amount={s.group.total} currency={currency} precision={given} />
                  </button>
                </div>
                {open === s.key && (
                  <ul className="ml-7 flex flex-col">
                    {s.group.children.map((c) => (
                      <li key={c.categoryId}>
                        <button
                          type="button"
                          onClick={() =>
                            onSelect({
                              name: nameOf(c.categoryId),
                              kind,
                              categoryId: c.categoryId,
                            })
                          }
                          className="flex w-full gap-2 rounded px-1 py-0.5 text-xs hover:bg-muted"
                        >
                          <span className="flex-1 text-left">{nameOf(c.categoryId)}</span>
                          <Money amount={c.total} currency={currency} precision={given} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
