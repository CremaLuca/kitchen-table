import type { AppDeps } from './context';
import { createApp, openApiConfig } from './http/app';

/** Builds the OpenAPI document without a database: handlers are never invoked. */
export function buildOpenApiDocument(): unknown {
  const stub = {} as AppDeps;
  return createApp(stub).getOpenAPI31Document(openApiConfig);
}
