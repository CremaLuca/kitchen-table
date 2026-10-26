import { describe, expect, it } from 'vitest';
import { formatMoney, isAmountPrefix, parseAmountText } from '../lib/money';

describe('formatMoney', () => {
  it('groups digits per locale and keeps the currency precision', () => {
    expect(formatMoney(123456n, 'EUR', 2, 'en')).toBe('1,234.56 EUR');
    expect(formatMoney('123456', 'EUR', 2, 'it')).toBe('1234,56 EUR');
    expect(formatMoney(-5n, 'EUR', 2, 'en')).toBe('-0.05 EUR');
    expect(formatMoney(100n, 'BUONO', 0, 'en')).toBe('100 BUONO');
  });

  it('is exact beyond float range', () => {
    expect(formatMoney(12345678901234567890n, 'BTC', 10, 'en')).toBe(
      '1,234,567,890.1234567890 BTC',
    );
  });
});

describe('parseAmountText', () => {
  it('parses decimals with either separator', () => {
    expect(parseAmountText('12.34', 2)).toBe(1234n);
    expect(parseAmountText('12,34', 2)).toBe(1234n);
    expect(parseAmountText('.5', 2)).toBe(50n);
    expect(parseAmountText('7.', 2)).toBe(700n);
    expect(parseAmountText('-0.5', 2)).toBe(-50n);
  });

  it('returns null for empty, incomplete or over-precise input', () => {
    expect(parseAmountText('', 2)).toBeNull();
    expect(parseAmountText('-', 2)).toBeNull();
    expect(parseAmountText('1.234', 2)).toBeNull();
  });
});

describe('isAmountPrefix', () => {
  it('limits decimals and sign', () => {
    expect(isAmountPrefix('1.2', 2, false)).toBe(true);
    expect(isAmountPrefix('1.234', 2, false)).toBe(false);
    expect(isAmountPrefix('-1', 2, false)).toBe(false);
    expect(isAmountPrefix('-1', 2, true)).toBe(true);
    expect(isAmountPrefix('1,', 0, false)).toBe(false);
  });
});
