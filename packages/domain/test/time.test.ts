import { describe, expect, it } from 'vitest';
import {
  addDays,
  endOfLocalDay,
  localDateOf,
  localTimeOf,
  monthGrid,
  parseLocalDate,
  startOfLocalDay,
  weekdayOf,
  zonedDateTimeToInstant,
} from '../src';

describe('wall-clock conversion', () => {
  it('keeps the local time of day across a DST change', () => {
    const winter = zonedDateTimeToInstant('2026-03-28', '09:30:00', 'Europe/Rome');
    const summer = zonedDateTimeToInstant('2026-03-30', '09:30:00', 'Europe/Rome');
    expect(winter.toISOString()).toBe('2026-03-28T08:30:00.000Z');
    expect(summer.toISOString()).toBe('2026-03-30T07:30:00.000Z');
    expect(localTimeOf(summer, 'Europe/Rome')).toBe('09:30:00');
  });

  it('moves a time skipped by the spring jump to just after the gap', () => {
    const at = zonedDateTimeToInstant('2026-03-29', '02:30:00', 'Europe/Rome');
    expect(localTimeOf(at, 'Europe/Rome')).toBe('03:30:00');
  });

  it('round-trips in zones with half-hour offsets', () => {
    const at = zonedDateTimeToInstant('2026-10-25', '23:45:10', 'Asia/Kolkata');
    expect(at.toISOString()).toBe('2026-10-25T18:15:10.000Z');
    expect(localDateOf(at, 'Asia/Kolkata')).toBe('2026-10-25');
  });
});

describe('local dates', () => {
  it('adds days across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
  });

  it('rejects invalid dates', () => {
    expect(() => parseLocalDate('2026-02-30')).toThrow();
    expect(() => parseLocalDate('2026-13-01')).toThrow();
  });
});

describe('timezone day bucketing', () => {
  it('buckets the same instant into different days per zone', () => {
    const instant = new Date('2026-03-10T23:30:00Z');
    expect(localDateOf(instant, 'UTC')).toBe('2026-03-10');
    expect(localDateOf(instant, 'Europe/Rome')).toBe('2026-03-11');
    expect(localDateOf(instant, 'America/Los_Angeles')).toBe('2026-03-10');
  });

  it('finds day boundaries at the exact instant', () => {
    const start = startOfLocalDay('2026-03-11', 'Europe/Rome');
    expect(start.toISOString()).toBe('2026-03-10T23:00:00.000Z');
    expect(localDateOf(new Date(start.getTime() - 1), 'Europe/Rome')).toBe('2026-03-10');
    expect(endOfLocalDay('2026-03-11', 'Europe/Rome').toISOString()).toBe(
      '2026-03-11T23:00:00.000Z',
    );
  });

  it('handles DST days with 23 and 25 hours', () => {
    const spring =
      endOfLocalDay('2026-03-29', 'Europe/Rome').getTime() -
      startOfLocalDay('2026-03-29', 'Europe/Rome').getTime();
    const autumn =
      endOfLocalDay('2026-10-25', 'Europe/Rome').getTime() -
      startOfLocalDay('2026-10-25', 'Europe/Rome').getTime();
    expect(spring).toBe(23 * 3_600_000);
    expect(autumn).toBe(25 * 3_600_000);
  });
});

describe('monthGrid', () => {
  it('always has 6 rows of 7', () => {
    for (let month = 1; month <= 12; month++) {
      for (const first of [0, 1, 6] as const) {
        const g = monthGrid(2026, month, first);
        expect(g).toHaveLength(6);
        for (const row of g) {
          expect(row).toHaveLength(7);
          expect(weekdayOf(row[0]!.date)).toBe(first);
        }
      }
    }
  });

  it('starts with the week containing day 1 (Monday first)', () => {
    // 2026-10-01 is a Thursday
    const g = monthGrid(2026, 10, 1);
    expect(g[0]![0]).toEqual({ date: '2026-09-28', inMonth: false });
    expect(g[0]![3]).toEqual({ date: '2026-10-01', inMonth: true });
  });

  it('can end with a row fully in the next month', () => {
    // Feb 2026 starts on Sunday, 28 days: Monday-first grid = 6 rows, last is March only
    const g = monthGrid(2026, 2, 1);
    expect(g[5]!.every((c) => !c.inMonth)).toBe(true);
  });

  it('respects Sunday as first day', () => {
    const g = monthGrid(2026, 2, 0);
    expect(g[0]![0]).toEqual({ date: '2026-02-01', inMonth: true });
  });
});
