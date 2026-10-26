import { describe, expect, it } from 'vitest';
import { syncConversion, normalizeRate, type ConversionState } from '../lib/conversion';

const empty: ConversionState = { amount: null, rate: '', destination: null };

describe('syncConversion', () => {
  it('derives the destination from amount and rate', () => {
    // 100.00 EUR at 1.085 -> 108.50 USD
    const next = syncConversion('rate', { amount: 10000n, rate: '1.085', destination: null }, 2, 2);
    expect(next.destination).toBe(10850n);
  });

  it('recomputes the destination when the amount changes and a rate is set', () => {
    const next = syncConversion(
      'amount',
      { amount: 20000n, rate: '1.085', destination: 10850n },
      2,
      2,
    );
    expect(next.destination).toBe(21700n);
  });

  it('derives the rate when the destination is edited', () => {
    const next = syncConversion(
      'destination',
      { amount: 10000n, rate: '', destination: 10850n },
      2,
      2,
    );
    expect(next.rate).toBe('1.085');
  });

  it('derives the rate from amount edits when only the destination is known', () => {
    const next = syncConversion('amount', { amount: 10000n, rate: '', destination: 20000n }, 2, 2);
    expect(next.rate).toBe('2');
  });

  it('respects different precisions', () => {
    // 10.00 EUR at 160 JPY per EUR -> 1600 JPY (0 decimals)
    expect(
      syncConversion('rate', { amount: 1000n, rate: '160', destination: null }, 2, 0).destination,
    ).toBe(1600n);
    // and back
    expect(
      syncConversion('destination', { amount: 1000n, rate: '', destination: 1600n }, 2, 0).rate,
    ).toBe('160');
  });

  it('round-trips: the derived rate reproduces the typed destination', () => {
    const derived = syncConversion(
      'destination',
      { amount: 3333n, rate: '', destination: 7777n },
      2,
      2,
    );
    const back = syncConversion('rate', { ...derived, destination: null }, 2, 2);
    expect(back.destination).toBe(7777n);
  });

  it('leaves state alone while inputs are incomplete or invalid', () => {
    expect(syncConversion('rate', { ...empty, rate: '1.1' }, 2, 2)).toEqual({
      ...empty,
      rate: '1.1',
    });
    expect(
      syncConversion('rate', { amount: 100n, rate: '0', destination: 5n }, 2, 2).destination,
    ).toBe(5n);
    expect(
      syncConversion('destination', { amount: null, rate: '', destination: 5n }, 2, 2).rate,
    ).toBe('');
  });
});

describe('normalizeRate', () => {
  it('accepts a comma and rejects non-positive or malformed text', () => {
    expect(normalizeRate('1,25')).toBe('1.25');
    expect(normalizeRate('0')).toBeNull();
    expect(normalizeRate('0.000')).toBeNull();
    expect(normalizeRate('1.')).toBeNull();
    expect(normalizeRate('')).toBeNull();
    expect(normalizeRate('-1')).toBeNull();
  });
});
