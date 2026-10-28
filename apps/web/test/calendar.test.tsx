import { monthGrid, type Weekday } from '@kitchen-table/domain';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { CalendarView } from '../components/calendar-view';
import { monthOf, shiftMonth, weekdayOrder } from '../lib/calendar';
import { keys } from '../lib/queries';
import type { Calendar } from '../lib/types';
import { renderApp } from './render';

function fixture(month: string, firstWeekday: Weekday, today: string): Calendar {
  const [year, m] = month.split('-').map(Number) as [number, number];
  return {
    year,
    month: m,
    firstWeekday,
    timezone: 'UTC',
    weeks: monthGrid(year, m, firstWeekday).map((row) =>
      row.map((c) => ({
        ...c,
        isToday: c.date === today,
        earnings: c.date === '2026-10-05' ? [{ currency: 'EUR', amount: '150000' }] : [],
        expenses: c.date === '2026-10-05' ? [{ currency: 'EUR', amount: '2550' }] : [],
        net: c.date === '2026-10-05' ? [{ currency: 'EUR', amount: '147450' }] : [],
      })),
    ),
    totals: {
      earnings: [{ currency: 'EUR', amount: '150000' }],
      expenses: [{ currency: 'EUR', amount: '2550' }],
      net: [{ currency: 'EUR', amount: '147450' }],
    },
  };
}

describe('week math', () => {
  it('orders weekdays from the first weekday', () => {
    expect(weekdayOrder(1)).toEqual([1, 2, 3, 4, 5, 6, 0]);
    expect(weekdayOrder(0)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(weekdayOrder(6)).toEqual([6, 0, 1, 2, 3, 4, 5]);
  });

  it('moves months across year boundaries', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-10', 14)).toBe('2027-12');
    expect(monthOf('2026-10-26')).toBe('2026-10');
  });
});

describe('CalendarView', () => {
  const show = (firstWeekday: Weekday) =>
    renderApp(<CalendarView month="2026-10" onMonthChange={() => undefined} />, (client) =>
      client.setQueryData(keys.calendar('2026-10'), fixture('2026-10', firstWeekday, '2026-10-26')),
    );

  it('renders six rows of seven days starting on the first weekday', () => {
    show(1);
    const rows = within(screen.getByRole('grid')).getAllByRole('row');
    // header + 6 weeks
    expect(rows).toHaveLength(7);
    expect(within(rows[0]!).getAllByRole('columnheader')[0]).toHaveTextContent('Mon');
    const first = within(rows[1]!).getAllByRole('gridcell');
    expect(first).toHaveLength(7);
    // 1 October 2026 is a Thursday, so a Monday-first grid starts on 28 September
    expect(first[0]).toHaveAttribute('data-date', '2026-09-28');
    expect(first[3]).toHaveAttribute('data-date', '2026-10-01');
  });

  it('starts on Sunday when configured', () => {
    show(0);
    const rows = within(screen.getByRole('grid')).getAllByRole('row');
    expect(within(rows[0]!).getAllByRole('columnheader')[0]).toHaveTextContent('Sun');
    expect(within(rows[1]!).getAllByRole('gridcell')[0]).toHaveAttribute('data-date', '2026-09-27');
  });

  it('marks today and greys days outside the month', () => {
    show(1);
    const today = document.querySelector('[data-date="2026-10-26"]')!;
    expect(today).toHaveAttribute('aria-current', 'date');
    expect(document.querySelector('[data-date="2026-10-25"]')).not.toHaveAttribute('aria-current');
    expect(document.querySelector('[data-date="2026-09-28"]')!.className).toContain(
      'text-muted-foreground',
    );
    expect(document.querySelector('[data-date="2026-10-10"]')!.className).not.toContain(
      'text-muted-foreground',
    );
  });

  it('shows daily sums and the monthly totals per currency', () => {
    show(1);
    const cell = document.querySelector('[data-date="2026-10-05"]')!;
    expect(cell).toHaveTextContent('+1,500.00');
    expect(cell).toHaveTextContent('-25.50');
    const totals = screen.getByRole('group', { name: 'Monthly totals' });
    expect(within(totals).queryByText('Currency')).not.toBeInTheDocument();
    expect(totals).toHaveTextContent('1,500.00 EUR');
    expect(totals).toHaveTextContent('1,474.50 EUR');
  });

  it('shows the signed net row only on days with earnings and expenses', () => {
    show(1);
    expect(document.querySelector('[data-date="2026-10-05"] [data-net]')).toHaveTextContent(
      '+1,474.50',
    );
    expect(document.querySelectorAll('[data-net]')).toHaveLength(1);
  });

  it('labels the first of a month with its number and inverts the header of today', () => {
    show(1);
    const number = (date: string) =>
      document.querySelector(`[data-date="${date}"] [data-testid="day-number"]`)!;
    expect(number('2026-10-01')).toHaveTextContent('1.10');
    expect(number('2026-10-02')).toHaveTextContent(/^2$/);
    expect(number('2026-10-26').className).toContain('bg-foreground');
    expect(number('2026-10-25').className).not.toContain('bg-foreground');
  });

  it('gives every cell a full-date label', () => {
    show(1);
    expect(document.querySelector('[data-date="2026-10-02"]')).toHaveAccessibleName(
      /Friday, October 2, 2026/,
    );
  });

  it('moves focus with the arrow keys', async () => {
    show(1);
    const user = userEvent.setup();
    document.querySelector<HTMLElement>('[data-date="2026-10-26"]')!.focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toHaveAttribute('data-date', '2026-10-27');
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toHaveAttribute('data-date', '2026-11-03');
    await user.keyboard('{ArrowLeft}{ArrowUp}');
    expect(document.activeElement).toHaveAttribute('data-date', '2026-10-26');
  });
});
