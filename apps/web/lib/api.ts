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
export const newId = () => crypto.randomUUID();
