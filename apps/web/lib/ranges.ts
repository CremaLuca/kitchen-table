import {
  addDays,
  budgetPeriod,
  formatLocalDate,
  parseLocalDate,
  weekdayOf,
  type LocalDate,
} from '@kitchen-table/domain';

export const RANGE_PRESETS = [
  'thisWeek',
  'last7',
  'thisMonth',
  'last30',
  'thisYear',
  'last365',
] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

export interface DateRange {
  from: LocalDate;
  to: LocalDate;
}

/** Inclusive range of a preset; "this ..." covers the whole period, "last N" ends today. */
export function presetRange(
  preset: RangePreset,
  today: LocalDate,
  firstWeekday: number,
): DateRange {
  switch (preset) {
    case 'thisWeek': {
      const from = addDays(today, -((weekdayOf(today) - firstWeekday + 7) % 7));
      return { from, to: addDays(from, 6) };
    }
    case 'last7':
      return { from: addDays(today, -6), to: today };
    case 'thisMonth': {
      const { start, end } = budgetPeriod('monthly', today);
      return { from: start, to: end };
    }
    case 'last30':
      return { from: addDays(today, -29), to: today };
    case 'thisYear': {
      const { year } = parseLocalDate(today);
      return { from: formatLocalDate(year, 1, 1), to: formatLocalDate(year, 12, 31) };
    }
    case 'last365':
      return { from: addDays(today, -364), to: today };
  }
}
