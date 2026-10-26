import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DomainError, convertAmount, rateFromAmounts } from '../src';

describe('convertAmount', () => {
  it('converts between precisions', () => {
    // 100.00 EUR at 1.0850 USD per EUR -> 108.50 USD
    expect(convertAmount(10_000n, 2, '1.0850', 2)).toBe(10_850n);
    // 100 buoni (0 decimals) at 0.005 BTC-like (10 decimals)
    expect(convertAmount(100n, 0, '0.005', 10)).toBe(5_000_000_000n);
    // 0.5 BTC (10 decimals) at 60000.5 EUR
    expect(convertAmount(5_000_000_000n, 10, '60000.5', 2)).toBe(3_000_025n);
  });

  it('rejects non-positive rates', () => {
    expect(() => convertAmount(1n, 2, '0', 2)).toThrow(DomainError);
    expect(() => convertAmount(1n, 2, '-1', 2)).toThrow(DomainError);
  });
});

describe('rateFromAmounts', () => {
  it('derives the rate', () => {
    expect(rateFromAmounts(10_000n, 2, 10_850n, 2)).toBe('1.085');
    expect(rateFromAmounts(100n, 0, 5_000_000_000n, 10)).toBe('0.005');
  });

  it('rejects non-positive amounts', () => {
    expect(() => rateFromAmounts(0n, 2, 5n, 2)).toThrow(DomainError);
  });

  it('round trips for 0 and 10 decimal currencies', () => {
    const precision = fc.constantFrom(0, 2, 10);
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 15n }),
        fc.bigInt({ min: 1n, max: 10n ** 15n }),
        precision,
        precision,
        (src, dst, sp, dp) => {
          const rate = rateFromAmounts(src, sp, dst, dp);
          expect(convertAmount(src, sp, rate, dp)).toBe(dst);
        },
      ),
    );
  });
});
