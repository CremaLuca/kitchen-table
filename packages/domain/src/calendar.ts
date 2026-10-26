import { dailyTotals, netOf, type CurrencyAmounts } from './balance';
import { localDateOf, monthGrid, type LocalDate, type Weekday } from './time';
import type { TransactionRecord } from './types';

export interface CalendarCell {
  date: LocalDate;
  inMonth: boolean;
  isToday: boolean;
  earnings: CurrencyAmounts;
  expenses: CurrencyAmounts;
  net: CurrencyAmounts;
}

export interface Calendar {
  weeks: CalendarCell[][];
  totals: { earnings: CurrencyAmounts; expenses: CurrencyAmounts; net: CurrencyAmounts };
}

/** Date range (inclusive) covered by the six-row grid, for loading rows. */
export function calendarRange(
  year: number,
  month: number,
  firstWeekday: Weekday,
): { from: LocalDate; to: LocalDate } {
  const grid = monthGrid(year, month, firstWeekday);
  return { from: grid[0]![0]!.date, to: grid[5]![6]!.date };
}

export function buildCalendar(input: {
  txs: Iterable<TransactionRecord>;
  year: number;
  month: number;
  firstWeekday: Weekday;
  timeZone: string;
  now: Date;
}): Calendar {
  const days = dailyTotals(input.txs, input.timeZone);
  const today = localDateOf(input.now, input.timeZone);
  const totals = { earnings: {} as CurrencyAmounts, expenses: {} as CurrencyAmounts };
  const weeks = monthGrid(input.year, input.month, input.firstWeekday).map((row) =>
    row.map((cell) => {
      const d = days.get(cell.date) ?? { earnings: {}, expenses: {} };
      if (cell.inMonth) {
        for (const [c, a] of Object.entries(d.earnings))
          totals.earnings[c] = (totals.earnings[c] ?? 0n) + a;
        for (const [c, a] of Object.entries(d.expenses))
          totals.expenses[c] = (totals.expenses[c] ?? 0n) + a;
      }
      return { ...cell, isToday: cell.date === today, ...d, net: netOf(d) };
    }),
  );
  return { weeks, totals: { ...totals, net: netOf(totals) } };
}
