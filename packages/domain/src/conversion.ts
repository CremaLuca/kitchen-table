import {
  DomainError,
  assertPrecision,
  divRound,
  formatDecimal,
  parseDecimal,
  pow10,
  type RoundingMode,
} from './money';

function parseRate(rate: string): { units: bigint; scale: number } {
  const d = parseDecimal(rate);
  if (d.units <= 0n) throw new DomainError('invalid_rate', 'rate must be positive');
  return d;
}

/** Destination minor units for a source amount at a rate (destination units per source unit). */
export function convertAmount(
  source: bigint,
  sourcePrecision: number,
  rate: string,
  destinationPrecision: number,
  mode: RoundingMode = 'half-away',
): bigint {
  assertPrecision(sourcePrecision);
  assertPrecision(destinationPrecision);
  const r = parseRate(rate);
  const num = source * r.units * pow10(destinationPrecision);
  return divRound(num, pow10(r.scale + sourcePrecision), mode);
}

function digits(n: bigint): number {
  return (n < 0n ? -n : n).toString().length;
}

/**
 * Rate implied by a source/destination pair. Scale is chosen so that
 * convertAmount(source, rate) reproduces the destination amount exactly.
 */
export function rateFromAmounts(
  source: bigint,
  sourcePrecision: number,
  destination: bigint,
  destinationPrecision: number,
): string {
  assertPrecision(sourcePrecision);
  assertPrecision(destinationPrecision);
  if (source <= 0n || destination <= 0n) {
    throw new DomainError('invalid_amount', 'conversion amounts must be positive');
  }
  const sourceIntDigits = Math.max(1, digits(source) - sourcePrecision);
  const scale = Math.max(6, destinationPrecision + sourceIntDigits + 2);
  const num = destination * pow10(sourcePrecision) * pow10(scale);
  const den = source * pow10(destinationPrecision);
  const units = divRound(num, den);
  const text = formatDecimal(units, scale);
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}
