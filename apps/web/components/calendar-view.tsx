'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type TouchEvent } from 'react';
import { dayLabel, monthLabel, shiftMonth, weekdayLabel, weekdayOrder } from '../lib/calendar';
import { useCalendar, useCurrencies, useTransactions } from '../lib/queries';
import { formatCompact } from '../lib/money';
import type { Amount, Calendar } from '../lib/types';
import { cn } from '../lib/utils';
import { Money } from './money';
import { useTransactionEditor } from './transaction-editor';
import { TransactionRow } from './transaction-row';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Sheet } from './ui/sheet';

const SWIPE_PX = 60;

/** Month grid with per-day sums, a totals header and a day sheet listing that day's transactions. */
export function CalendarView({
  month,
  onMonthChange,
}: {
  month: string;
  onMonthChange: (month: string) => void;
}) {
  const t = useTranslations('calendar');
  const locale = useLocale();
  const { data } = useCalendar(month);
  const [day, setDay] = useState<string | null>(null);
  const [touchX, setTouchX] = useState<number | null>(null);

  const onTouchEnd = (e: TouchEvent) => {
    const x = e.changedTouches[0]?.clientX;
    if (touchX !== null && x !== undefined && Math.abs(x - touchX) > SWIPE_PX) {
      onMonthChange(shiftMonth(month, x < touchX ? 1 : -1));
    }
    setTouchX(null);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('previous')}
          onClick={() => onMonthChange(shiftMonth(month, -1))}
        >
          <ChevronLeft className="size-5" />
        </Button>
        <h1 className="flex-1 text-center text-lg font-semibold capitalize">
          {monthLabel(month, locale)}
        </h1>
        <Input
          type="month"
          aria-label={t('pickMonth')}
          value={month}
          onChange={(e) => e.target.value && onMonthChange(e.target.value)}
          className="w-40"
        />
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('next')}
          onClick={() => onMonthChange(shiftMonth(month, 1))}
        >
          <ChevronRight className="size-5" />
        </Button>
      </div>

      {data && <Totals totals={data.totals} />}

      {data && (
        <div
          role="grid"
          aria-label={monthLabel(month, locale)}
          onTouchStart={(e) => setTouchX(e.touches[0]?.clientX ?? null)}
          onTouchEnd={onTouchEnd}
        >
          <div role="row" className="grid grid-cols-7 text-center text-xs text-muted-foreground">
            {weekdayOrder(data.firstWeekday).map((wd) => (
              <span key={wd} role="columnheader" className="py-1">
                {weekdayLabel(wd, locale)}
              </span>
            ))}
          </div>
          {data.weeks.map((week) => (
            <div key={week[0]!.date} role="row" className="grid grid-cols-7">
              {week.map((cell) => (
                <DayCell
                  key={cell.date}
                  cell={cell}
                  multiCurrency={isMultiCurrency(data)}
                  onSelect={() => setDay(cell.date)}
                />
              ))}
            </div>
          ))}
        </div>
      )}

      <DaySheet day={day} onClose={() => setDay(null)} />
    </div>
  );
}

function isMultiCurrency(cal: Calendar): boolean {
  const codes = new Set<string>();
  for (const list of [cal.totals.earnings, cal.totals.expenses]) {
    for (const a of list) codes.add(a.currency);
  }
  return codes.size > 1;
}

function Totals({ totals }: { totals: Calendar['totals'] }) {
  const t = useTranslations('calendar');
  const currencies = [
    ...new Set([...totals.earnings, ...totals.expenses, ...totals.net].map((a) => a.currency)),
  ].sort();
  const pick = (list: Amount[], code: string) =>
    list.find((a) => a.currency === code)?.amount ?? '0';

  if (currencies.length === 0) return <p className="text-sm text-muted-foreground">{t('empty')}</p>;
  return (
    <table className="w-full text-sm" aria-label={t('totals')}>
      <thead className="text-xs text-muted-foreground">
        <tr>
          <th className="text-left font-normal">{t('currency')}</th>
          <th className="text-right font-normal">{t('earnings')}</th>
          <th className="text-right font-normal">{t('expenses')}</th>
          <th className="text-right font-normal">{t('net')}</th>
        </tr>
      </thead>
      <tbody>
        {currencies.map((code) => (
          <tr key={code}>
            <th className="text-left font-medium">{code}</th>
            <td className="text-right">
              <Money amount={pick(totals.earnings, code)} currency={code} tone="earning" />
            </td>
            <td className="text-right">
              <Money amount={pick(totals.expenses, code)} currency={code} tone="expense" />
            </td>
            <td className="text-right">
              <Money amount={pick(totals.net, code)} currency={code} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function DayCell({
  cell,
  multiCurrency,
  onSelect,
}: {
  cell: Calendar['weeks'][number][number];
  multiCurrency: boolean;
  onSelect: () => void;
}) {
  const locale = useLocale();
  const { data: currencies } = useCurrencies();
  const precision = (code: string) => currencies?.find((c) => c.code === code)?.precision ?? 2;
  const line = (a: Amount) =>
    `${multiCurrency ? `${a.currency} ` : ''}${formatCompact(a.amount, precision(a.currency), locale)}`;

  return (
    <button
      type="button"
      role="gridcell"
      data-date={cell.date}
      aria-current={cell.isToday ? 'date' : undefined}
      onClick={onSelect}
      className={cn(
        'flex min-h-16 flex-col items-stretch gap-0.5 border border-border p-1 text-left hover:bg-muted md:min-h-24',
        !cell.inMonth && 'bg-muted/50 text-muted-foreground',
        cell.isToday && 'ring-2 ring-inset ring-primary',
      )}
    >
      <span className={cn('text-xs', cell.isToday && 'font-bold text-primary')}>
        {Number(cell.date.slice(8))}
      </span>
      {cell.earnings.map((a) => (
        <span key={`e${a.currency}`} className="truncate text-[10px] leading-tight text-earning">
          +{line(a)}
        </span>
      ))}
      {cell.expenses.map((a) => (
        <span key={`x${a.currency}`} className="truncate text-[10px] leading-tight text-expense">
          -{line({ ...a, amount: a.amount.replace('-', '') })}
        </span>
      ))}
    </button>
  );
}

function DaySheet({ day, onClose }: { day: string | null; onClose: () => void }) {
  const t = useTranslations('calendar');
  const locale = useLocale();
  const open = useTransactionEditor();
  const { data: items, isLoading } = useTransactions(day ?? '', day ?? '', day !== null);

  return (
    <Sheet
      open={day !== null}
      onOpenChange={(o) => !o && onClose()}
      title={day ? dayLabel(day, locale) : ''}
    >
      {isLoading && <p className="text-sm text-muted-foreground">…</p>}
      <ul className="flex flex-col">
        {(items ?? []).map((tx) => (
          <TransactionRow
            key={tx.id}
            tx={tx}
            onSelect={(selected) => open({ transaction: selected })}
          />
        ))}
      </ul>
      {items?.length === 0 && (
        <p className="py-2 text-sm text-muted-foreground">{t('noTransactions')}</p>
      )}
      <Button
        variant="outline"
        className="mt-3 w-full"
        onClick={() => day && open({ defaults: { date: day } })}
      >
        + {t('addToDay')}
      </Button>
    </Sheet>
  );
}
