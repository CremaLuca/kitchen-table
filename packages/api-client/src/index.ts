import createClient, { type ClientOptions } from 'openapi-fetch';
import type { paths } from './schema';

export type { components, paths } from './schema';

export interface ApiClientOptions {
  /** Origin of the app, or '' for same-origin browser calls. */
  baseUrl: string;
  /** Per-user API key, sent as a Bearer token. */
  apiKey?: string;
  /** Extra headers, e.g. the incoming request's `cookie` for server-rendered pages. */
  headers?: Record<string, string>;
  fetch?: ClientOptions['fetch'];
}

export function createApiClient(options: ApiClientOptions) {
  const headers = {
    ...options.headers,
    ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
  };
  return createClient<paths>({
    baseUrl: options.baseUrl,
    headers,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
}

export type ApiClient = ReturnType<typeof createApiClient>;
