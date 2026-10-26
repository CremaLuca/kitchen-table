import { describe, expect, it } from 'vitest';
import { fromZonedInput, inputForDay, toZonedInput } from '../lib/datetime';
import { presetRange } from '../lib/ranges';
import en from '../messages/en.json';
import it_ from '../messages/it.json';

describe('zoned datetime input', () => {
  it('shows an instant as wall-clock time in the timezone', () => {
    expect(toZonedInput(new Date('2026-10-25T12:30:00Z'), 'Europe/Rome')).toBe('2026-10-25T13:30');
    expect(toZonedInput(new Date('2026-07-01T12:30:00Z'), 'Europe/Rome')).toBe('2026-07-01T14:30');
    expect(toZonedInput(new Date('2026-07-01T00:30:00Z'), 'America/New_York')).toBe(
      '2026-06-30T20:30',
    );
  });

  it('parses wall-clock time back to the same instant', () => {
    expect(fromZonedInput('2026-07-01T14:30', 'Europe/Rome').toISOString()).toBe(
      '2026-07-01T12:30:00.000Z',
    );
    expect(fromZonedInput('2026-12-01T14:30', 'Europe/Rome').toISOString()).toBe(
      '2026-12-01T13:30:00.000Z',
    );
    expect(fromZonedInput('2026-06-30T20:30', 'America/New_York').toISOString()).toBe(
      '2026-07-01T00:30:00.000Z',
    );
  });

  it('round-trips across a DST change', () => {
    // Europe/Rome springs forward on 2026-03-29 at 02:00.
    for (const text of [
      '2026-03-29T01:30',
      '2026-03-29T03:30',
      '2026-10-25T01:30',
      '2026-10-25T03:30',
    ]) {
      expect(toZonedInput(fromZonedInput(text, 'Europe/Rome'), 'Europe/Rome')).toBe(text);
    }
  });

  it('uses noon for days other than today', () => {
    const now = new Date('2026-10-26T08:15:00Z');
    expect(inputForDay('2026-10-20', 'UTC', now)).toBe('2026-10-20T12:00');
    expect(inputForDay('2026-10-26', 'UTC', now)).toBe('2026-10-26T08:15');
  });
});

describe('presetRange', () => {
  const today = '2026-10-28'; // a Wednesday
  it('covers whole periods for "this ..." presets', () => {
    expect(presetRange('thisWeek', today, 1)).toEqual({ from: '2026-10-26', to: '2026-11-01' });
    expect(presetRange('thisWeek', today, 0)).toEqual({ from: '2026-10-25', to: '2026-10-31' });
    expect(presetRange('thisMonth', today, 1)).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(presetRange('thisYear', today, 1)).toEqual({ from: '2026-01-01', to: '2026-12-31' });
  });

  it('ends today for "last N" presets', () => {
    expect(presetRange('last7', today, 1)).toEqual({ from: '2026-10-22', to: today });
    expect(presetRange('last30', today, 1)).toEqual({ from: '2026-09-29', to: today });
    expect(presetRange('last365', today, 1)).toEqual({ from: '2025-10-29', to: today });
  });
});

describe('messages', () => {
  const flat = (o: object, prefix = ''): string[] =>
    Object.entries(o).flatMap(([k, v]) =>
      typeof v === 'object' ? flat(v as object, `${prefix}${k}.`) : [`${prefix}${k}`],
    );

  it('en and it define the same keys', () => {
    expect(flat(it_).sort()).toEqual(flat(en).sort());
  });
});
