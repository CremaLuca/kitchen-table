import { convertAmount, rateFromAmounts } from '@kitchen-table/domain';

export interface ConversionState {
  /** Source amount, minor units. */
  amount: bigint | null;
  /** Destination units per source unit, as typed. */
  rate: string;
  /** Destination amount, minor units. */
  destination: bigint | null;
}

export type ConversionField = keyof ConversionState;

const RATE_RE = /^\d+(\.\d+)?$/;

/** Accepts "," as separator; null while the text is not a positive decimal. */
export function normalizeRate(text: string): string | null {
  const t = text.trim().replace(',', '.');
  return RATE_RE.test(t) && /[1-9]/.test(t) ? t : null;
}

/**
 * Keeps amount, rate and destination consistent after `edited` changed.
 * Editing the destination derives the rate; the other two edits derive the destination.
 */
export function syncConversion(
  edited: ConversionField,
  state: ConversionState,
  sourcePrecision: number,
  destinationPrecision: number,
): ConversionState {
  const rate = normalizeRate(state.rate);
  const { amount, destination } = state;
  const positive = (v: bigint | null): v is bigint => v !== null && v > 0n;

  if (edited === 'destination') {
    if (positive(amount) && positive(destination)) {
      return {
        ...state,
        rate: rateFromAmounts(amount, sourcePrecision, destination, destinationPrecision),
      };
    }
    return state;
  }
  if (positive(amount) && rate) {
    return {
      ...state,
      destination: convertAmount(amount, sourcePrecision, rate, destinationPrecision),
    };
  }
  if (edited === 'amount' && positive(amount) && positive(destination)) {
    return {
      ...state,
      rate: rateFromAmounts(amount, sourcePrecision, destination, destinationPrecision),
    };
  }
  return state;
}
