import { DomainError } from './money';
import {
  addDays,
  compareDates,
  daysInMonth,
  formatLocalDate,
  parseLocalDate,
  type LocalDate,
} from './time';

export type Frequency = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface RecurrenceRule {
  frequency: Frequency;
  /** Every N units, default 1. */
  interval?: number;
  startDate: LocalDate;
  /** Inclusive; null/undefined repeats forever. */
  endDate?: LocalDate | null;
}

/** Date of occurrence n (0 = start). Month/year steps clamp to the last day of the month. */
export function occurrenceDate(rule: RecurrenceRule, n: number): LocalDate {
  const interval = rule.interval ?? 1;
  if (!Number.isInteger(interval) || interval < 1) {
    throw new DomainError('invalid_interval', 'interval must be a positive integer');
  }
  const steps = n * interval;
  switch (rule.frequency) {
    case 'daily':
      return addDays(rule.startDate, steps);
    case 'weekly':
      return addDays(rule.startDate, steps * 7);
    case 'monthly':
    case 'yearly': {
      const { year, month, day } = parseLocalDate(rule.startDate);
      const monthsToAdd = rule.frequency === 'monthly' ? steps : steps * 12;
      const total = year * 12 + (month - 1) + monthsToAdd;
      const y = Math.floor(total / 12);
      const m = (total % 12) + 1;
      return formatLocalDate(y, m, Math.min(day, daysInMonth(y, m)));
    }
  }
}

/** Occurrence dates within [from, to], inclusive, honoring the rule's end date. */
export function occurrencesBetween(
  rule: RecurrenceRule,
  from: LocalDate,
  to: LocalDate,
): LocalDate[] {
  const out: LocalDate[] = [];
  const limit = rule.endDate && compareDates(rule.endDate, to) < 0 ? rule.endDate : to;
  for (let n = 0; ; n++) {
    const d = occurrenceDate(rule, n);
    if (compareDates(d, limit) > 0) break;
    if (compareDates(d, from) >= 0) out.push(d);
  }
  return out;
}
