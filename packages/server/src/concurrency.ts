import { ConflictError } from './errors';

type Json = string | number | boolean | null | undefined | Date | bigint;

function normalize(v: Json): string | number | boolean | null {
  if (v === undefined || v === null) return null;
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'bigint') return v.toString();
  return v;
}

/** True when every key in `values` already holds the same value in `existing`. */
export function sameValues(existing: object, values: Record<string, Json>): boolean {
  const row = existing as Record<string, Json>;
  return Object.entries(values).every(([k, v]) => normalize(row[k]) === normalize(v));
}

/**
 * Optimistic concurrency for PUT-by-id: an update must carry the `updatedAt` it was based on.
 * A repeated identical request (retry) is a replay and not an error.
 */
export function resolveWrite(
  existing: { updatedAt: Date },
  providedUpdatedAt: string | undefined,
  unchanged: boolean,
): 'update' | 'replay' {
  if (
    providedUpdatedAt !== undefined &&
    new Date(providedUpdatedAt).getTime() === existing.updatedAt.getTime()
  ) {
    return unchanged ? 'replay' : 'update';
  }
  if (unchanged) return 'replay';
  throw new ConflictError(
    'conflict',
    'The resource changed since it was read; send the current updatedAt to overwrite it',
    { updatedAt: existing.updatedAt.toISOString() },
  );
}

export const MAX_LIMIT = 200;
export const DEFAULT_LIMIT = 50;
