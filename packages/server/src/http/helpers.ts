import { createRoute, type OpenAPIHono, type z } from '@hono/zod-openapi';
import type { Actor } from '../authz';
import { ForbiddenError } from '../errors';
import { ErrorSchema } from './schemas';

export interface AppEnv {
  Variables: { actor: Actor };
}
export type App = OpenAPIHono<AppEnv>;

export const API_PREFIX = '/api/v1';

export const security = [{ bearerAuth: [] }];

export const json = <T extends z.ZodType>(schema: T, description: string) => ({
  description,
  content: { 'application/json': { schema } },
});

const err = (description: string) => json(ErrorSchema, description);

/** Responses every authenticated route can produce. */
export const authErrors = {
  401: err('Missing or invalid credentials'),
  403: err('Not allowed'),
} as const;

export const lookupErrors = { ...authErrors, 404: err('Not found') } as const;
export const writeErrors = {
  ...lookupErrors,
  400: err('Malformed request'),
  409: err('Conflict, e.g. stale updatedAt or resource in use'),
  422: err('Request is well-formed but violates a rule'),
} as const;

export const noContent = { description: 'Deleted' } as const;

/** CSRF defence in depth for cookie-based writes: a present Origin must be our own. */
export function assertSameOrigin(origin: string | undefined, publicUrl: string): void {
  if (origin && origin !== new URL(publicUrl).origin) {
    throw new ForbiddenError('Cross-origin request rejected');
  }
}

export const route = createRoute;
