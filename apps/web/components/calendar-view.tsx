'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type KeyboardEvent, type TouchEvent } from 'react';
import {
  dayLabel,
  monthLabel,
  shiftDate,
  shiftMonth,
  weekdayLabel,
  weekdayOrder,
} from '../lib/calendar';
import { useCalendar, useCurrencies, useTransactions } from '../lib/queries';
import { formatCompact } from '../lib/money';
import { usePendingOverlay } from '../lib/pending';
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
  const [focusDate, setFocusDate] = useState<string | null>(null);

  const onTouchEnd = (e: TouchEvent) => {
    const x = e.changedTouches[0]?.clientX;
    if (touchX !== null && x !== undefined && Math.abs(x - touchX) > SWIPE_PX) {
      onMonthChange(shiftMonth(month, x < touchX ? 1 : -1));
    }
    setTouchX(null);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const from = (e.target as HTMLElement).dataset.date;
    if (!from) return;
    const step: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    const delta = step[e.key];
    if (delta === undefined) return;
    e.preventDefault();
    const target = e.currentTarget.querySelector<HTMLElement>(
      `[data-date="${shiftDate(from, delta)}"]`,
    );
    target?.focus();
  };

  const tabbableDate =
    focusDate && data?.weeks.some((w) => w.some((c) => c.date === focusDate))
      ? focusDate
      : (data?.weeks.flat().find((c) => c.isToday)?.date ?? `${month}-01`);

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
          onKeyDown={onKeyDown}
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
                  tabbable={cell.date === tabbableDate}
                  onFocusCell={() => setFocusDate(cell.date)}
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
    for (const a of list) codes.add(`${a.currency}|${a.precision ?? ''}`);
  }
  return codes.size > 1;
}

function Totals({ totals }: { totals: Calendar['totals'] }) {
  const t = useTranslations('calendar');
  // One row per code and precision; the precision is only set when owners disagree on it.
  const rowKey = (a: Amount) => `${a.currency}|${a.precision ?? ''}`;
  const rows = new Map<string, Amount>();
  for (const a of [...totals.earnings, ...totals.expenses, ...totals.net]) rows.set(rowKey(a), a);
  const sorted = [...rows.values()].sort((a, b) => rowKey(a).localeCompare(rowKey(b)));
  const pick = (list: Amount[], row: Amount) =>
    list.find((a) => rowKey(a) === rowKey(row))?.amount ?? '0';

  if (sorted.length === 0) return <p className="text-sm text-muted-foreground">{t('empty')}</p>;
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
        {sorted.map((row) => (
          <tr key={rowKey(row)}>
            <th className="text-left font-medium">
              {row.currency}
              {row.precision !== undefined && (
                <span className="font-normal text-muted-foreground"> ({row.precision})</span>
              )}
            </th>
            <td className="text-right">
              <Money
                amount={pick(totals.earnings, row)}
                currency={row.currency}
                precision={row.precision}
                tone="earning"
              />
            </td>
            <td className="text-right">
              <Money
                amount={pick(totals.expenses, row)}
                currency={row.currency}
                precision={row.precision}
                tone="expense"
              />
            </td>
            <td className="text-right">
              <Money
                amount={pick(totals.net, row)}
                currency={row.currency}
                precision={row.precision}
              />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const amountKey = (a: Amount) => `${a.currency}|${a.precision ?? ''}`;

function DayCell({
  cell,
  multiCurrency,
  tabbable,
  onFocusCell,
  onSelect,
}: {
  cell: Calendar['weeks'][number][number];
  multiCurrency: boolean;
  tabbable: boolean;
  onFocusCell: () => void;
  onSelect: () => void;
}) {
  const locale = useLocale();
  const { data: currencies } = useCurrencies();
  const precision = (code: string) => currencies?.find((c) => c.code === code)?.precision ?? 2;
  const line = (a: Amount) =>
    `${multiCurrency ? `${a.currency} ` : ''}${formatCompact(a.amount, a.precision ?? precision(a.currency), locale)}`;
  const abs = (a: Amount): Amount => ({ ...a, amount: a.amount.replace('-', '') });
  // Net is only shown for a currency that has both earnings and expenses that day.
  const net = cell.net.filter(
    (n) =>
      cell.earnings.some((e) => amountKey(e) === amountKey(n)) &&
      cell.expenses.some((e) => amountKey(e) === amountKey(n)),
  );
  const day = Number(cell.date.slice(8));
  // The first of each month carries the month number, e.g. "1.10".
  const dayText = day === 1 ? `1.${Number(cell.date.slice(5, 7))}` : String(day);
  const netText = (a: Amount) => `${a.amount.startsWith('-') ? '-' : '+'}${line(abs(a))}`;
  // The accessible name starts with the visible text so voice control can target the cell.
  const label = [
    [
      dayText,
      ...cell.earnings.map((a) => `+${line(a)}`),
      ...cell.expenses.map((a) => `-${line(abs(a))}`),
      ...net.map(netText),
    ].join(' '),
    dayLabel(cell.date, locale),
  ].join(', ');

  return (
    <button
      type="button"
      role="gridcell"
      data-date={cell.date}
      aria-label={label}
      aria-current={cell.isToday ? 'date' : undefined}
      tabIndex={tabbable ? 0 : -1}
      onFocus={onFocusCell}
      onClick={onSelect}
      className={cn(
        'flex min-h-16 flex-col items-stretch gap-0.5 border border-border p-1 text-left hover:bg-muted md:min-h-24',
        !cell.inMonth && 'bg-muted/50 text-muted-foreground',
      )}
    >
      <span
        data-testid="day-number"
        className={cn(
          'w-fit rounded px-1 text-xs',
          cell.isToday && 'bg-foreground font-bold text-background',
        )}
      >
        {dayText}
      </span>
      {cell.earnings.map((a) => (
        <span key={`e${amountKey(a)}`} className="truncate text-[10px] leading-tight text-earning">
          +{line(a)}
        </span>
      ))}
      {cell.expenses.map((a) => (
        <span key={`x${amountKey(a)}`} className="truncate text-[10px] leading-tight text-expense">
          -{line(abs(a))}
        </span>
      ))}
      {net.map((a) => (
        <span
          key={`n${amountKey(a)}`}
          data-net
          className="truncate text-[10px] leading-tight text-foreground"
        >
          {netText(a)}
        </span>
      ))}
    </button>
  );
}

function DaySheet({ day, onClose }: { day: string | null; onClose: () => void }) {
  const t = useTranslations('calendar');
  const locale = useLocale();
  const open = useTransactionEditor();
  const { data: stored, isLoading } = useTransactions(day ?? '', day ?? '', day !== null);
  const items = usePendingOverlay(stored, day ? { from: day, to: day } : undefined);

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
            onSelect={(selected) => open({ transaction: selected, back: true })}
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
