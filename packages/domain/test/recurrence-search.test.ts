import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { occurrenceDate, occurrencesBetween, parseSearch } from '../src';

describe('recurrence', () => {
  it('clamps to the last day of the month without drifting', () => {
    const rule = { frequency: 'monthly', startDate: '2026-01-31' } as const;
    expect(occurrencesBetween(rule, '2026-01-01', '2026-05-31')).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
    ]);
  });

  it('handles day 29 and 30 and leap years', () => {
    expect(occurrenceDate({ frequency: 'monthly', startDate: '2028-01-29' }, 1)).toBe('2028-02-29');
    expect(occurrenceDate({ frequency: 'monthly', startDate: '2027-01-29' }, 1)).toBe('2027-02-28');
    expect(occurrenceDate({ frequency: 'monthly', startDate: '2026-01-30' }, 1)).toBe('2026-02-28');
    expect(occurrenceDate({ frequency: 'yearly', startDate: '2028-02-29' }, 1)).toBe('2029-02-28');
    expect(occurrenceDate({ frequency: 'yearly', startDate: '2028-02-29' }, 4)).toBe('2032-02-29');
  });

  it('supports daily, weekly, intervals and end dates', () => {
    expect(
      occurrencesBetween(
        { frequency: 'daily', startDate: '2026-10-30' },
        '2026-10-30',
        '2026-11-02',
      ),
    ).toEqual(['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02']);
    expect(
      occurrencesBetween(
        { frequency: 'weekly', interval: 2, startDate: '2026-10-01' },
        '2026-10-02',
        '2026-11-30',
      ),
    ).toEqual(['2026-10-15', '2026-10-29', '2026-11-12', '2026-11-26']);
    expect(
      occurrencesBetween(
        { frequency: 'monthly', startDate: '2026-01-15', endDate: '2026-03-15' },
        '2026-01-01',
        '2030-01-01',
      ),
    ).toEqual(['2026-01-15', '2026-02-15', '2026-03-15']);
  });

  it('monthly occurrences always land in the expected month and never exceed the anchor day', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 31 }), fc.integer({ min: 0, max: 400 }), (day, n) => {
        const start = `2026-01-${String(day).padStart(2, '0')}`;
        const out = occurrenceDate({ frequency: 'monthly', startDate: start }, n);
        const total = 2026 * 12 + n;
        expect(Number(out.slice(0, 4)) * 12 + Number(out.slice(5, 7)) - 1).toBe(total);
        expect(Number(out.slice(8))).toBeLessThanOrEqual(day);
      }),
    );
  });
});

describe('parseSearch', () => {
  it('searches all fields when there is no keyword', () => {
    expect(parseSearch('a transaction')).toEqual({
      terms: [{ kind: 'text', field: 'any', value: 'a transaction' }],
      errors: [],
    });
  });

  it('keyword value runs to the next keyword', () => {
    expect(parseSearch('_note: a transaction')).toEqual({
      terms: [{ kind: 'text', field: 'note', value: 'a transaction' }],
      errors: [],
    });
    expect(parseSearch('a transaction _type: earning')).toEqual({
      terms: [
        { kind: 'text', field: 'any', value: 'a transaction' },
        { kind: 'type', values: ['earning'] },
      ],
      errors: [],
    });
  });

  it('parses every keyword', () => {
    const q = parseSearch(
      '_name: coffee _note: "with milk" _tag: daily _account: Cash _category: Food _currency: EUR _owner: Anna _type: expense transfer _amount: >=10.5 _date: 2026-10',
    );
    expect(q.errors).toEqual([]);
    expect(q.terms).toEqual([
      { kind: 'text', field: 'name', value: 'coffee' },
      { kind: 'text', field: 'note', value: 'with milk' },
      { kind: 'text', field: 'tag', value: 'daily' },
      { kind: 'text', field: 'account', value: 'Cash' },
      { kind: 'text', field: 'category', value: 'Food' },
      { kind: 'text', field: 'currency', value: 'EUR' },
      { kind: 'text', field: 'owner', value: 'Anna' },
      { kind: 'type', values: ['expense', 'transfer'] },
      { kind: 'amount', min: { value: '10.5', inclusive: true } },
      { kind: 'date', from: '2026-10-01', to: '2026-10-31' },
    ]);
  });

  it('parses amount and date ranges and comparisons', () => {
    expect(parseSearch('_amount: 10..20').terms[0]).toEqual({
      kind: 'amount',
      min: { value: '10', inclusive: true },
      max: { value: '20', inclusive: true },
    });
    expect(parseSearch('_amount: <5').terms[0]).toEqual({
      kind: 'amount',
      max: { value: '5', inclusive: false },
    });
    expect(parseSearch('_date: 2026-01-01..2026-02').terms[0]).toEqual({
      kind: 'date',
      from: '2026-01-01',
      to: '2026-02-28',
    });
    expect(parseSearch('_date: >2026-10-31').terms[0]).toEqual({
      kind: 'date',
      from: '2026-11-01',
    });
  });

  it('reports errors instead of throwing', () => {
    expect(parseSearch('_type: bogus').errors).toHaveLength(1);
    expect(parseSearch('_amount: abc').errors).toHaveLength(1);
    expect(parseSearch('_date: 2026-13-01').errors).toHaveLength(1);
    expect(parseSearch('_note:').errors).toHaveLength(1);
  });

  it('treats the legacy form without underscore as plain text', () => {
    expect(parseSearch('note: a')).toEqual({
      terms: [{ kind: 'text', field: 'any', value: 'note: a' }],
      errors: [],
    });
  });

  it('never throws on arbitrary input', () => {
    fc.assert(fc.property(fc.string(), (s) => void parseSearch(s)));
  });
});
