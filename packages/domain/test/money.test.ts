import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DomainError, divRound, formatAmount, parseAmount, rescale } from '../src';

describe('parseAmount/formatAmount', () => {
  it('parses and formats with precision', () => {
    expect(parseAmount('12.34', 2)).toBe(1234n);
    expect(parseAmount('-0.05', 2)).toBe(-5n);
    expect(parseAmount('100', 0)).toBe(100n);
    expect(parseAmount('1.5', 10)).toBe(15_000_000_000n);
    expect(formatAmount(1234n, 2)).toBe('12.34');
    expect(formatAmount(-5n, 2)).toBe('-0.05');
    expect(formatAmount(7n, 0)).toBe('7');
    expect(formatAmount(1n, 10)).toBe('0.0000000001');
  });

  it('rejects lossy and malformed input', () => {
    expect(() => parseAmount('1.234', 2)).toThrow(DomainError);
    expect(() => parseAmount('1.5', 0)).toThrow(DomainError);
    expect(() => parseAmount('abc', 2)).toThrow(DomainError);
    expect(() => parseAmount('1,5', 2)).toThrow(DomainError);
  });

  it('round trips', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: -(10n ** 30n), max: 10n ** 30n }),
        fc.integer({ min: 0, max: 18 }),
        (n, p) => {
          expect(parseAmount(formatAmount(n, p), p)).toBe(n);
        },
      ),
    );
  });
});

describe('divRound', () => {
  it('rounds per mode', () => {
    expect(divRound(5n, 2n)).toBe(3n);
    expect(divRound(-5n, 2n)).toBe(-3n);
    expect(divRound(5n, 2n, 'half-even')).toBe(2n);
    expect(divRound(7n, 2n, 'half-even')).toBe(4n);
    expect(divRound(-5n, 2n, 'floor')).toBe(-3n);
    expect(divRound(-5n, 2n, 'ceil')).toBe(-2n);
    expect(divRound(-5n, 2n, 'trunc')).toBe(-2n);
    expect(divRound(4n, 2n, 'floor')).toBe(2n);
  });

  it('stays within one unit of the exact quotient', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: -(10n ** 20n), max: 10n ** 20n }),
        fc.bigInt({ min: 1n, max: 10n ** 10n }),
        (n, d) => {
          const q = divRound(n, d);
          expect(2n * (n - q * d) <= d && 2n * (n - q * d) >= -d).toBe(true);
        },
      ),
    );
  });
});

describe('rescale', () => {
  it('moves between precisions', () => {
    expect(rescale(150n, 2, 4)).toBe(15_000n);
    expect(rescale(15_050n, 4, 2)).toBe(151n);
    expect(rescale(15_049n, 4, 2)).toBe(150n);
  });
});
