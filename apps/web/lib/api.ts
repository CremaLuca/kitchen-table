import { createApiClient } from '@kitchen-table/api-client';

export const api = createApiClient({ baseUrl: '' });

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface Result<D> {
  data?: D;
  error?: unknown;
  response: Response;
}

/** Returns the body of a successful call or throws an `ApiError` carrying the server's error code. */
export async function unwrap<D>(call: Promise<Result<D>>): Promise<D> {
  const { data, error, response } = await call;
  if (response.ok) return data as D;
  const e = (error ?? {}) as { code?: string; message?: string; details?: unknown };
  throw new ApiError(
    response.status,
    e.code ?? 'unknown',
    e.message ?? response.statusText,
    e.details,
  );
}

/** A fresh id for a new row; writes are PUTs by client-generated UUID. */
export function newId(): string {
  // randomUUID exists only in secure contexts (HTTPS, localhost); the app may be served over plain HTTP.
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
