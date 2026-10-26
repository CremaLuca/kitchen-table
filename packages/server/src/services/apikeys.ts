import { and, desc, eq } from 'drizzle-orm';
import type { AppDeps } from '../context';
import { apikey } from '../db/auth-schema';
import { NotFoundError } from '../errors';

export interface ApiKeyDto {
  id: string;
  name: string | null;
  /** First characters of the key, for recognition; the full key is shown only once. */
  start: string | null;
  createdAt: Date;
  expiresAt: Date | null;
}

const columns = {
  id: apikey.id,
  name: apikey.name,
  start: apikey.start,
  createdAt: apikey.createdAt,
  expiresAt: apikey.expiresAt,
};

export async function listApiKeys(deps: Pick<AppDeps, 'db'>, userId: string): Promise<ApiKeyDto[]> {
  return deps.db
    .select(columns)
    .from(apikey)
    .where(eq(apikey.referenceId, userId))
    .orderBy(desc(apikey.createdAt));
}

/** Keys are hashed at rest by Better Auth; the plaintext is returned once. */
export async function createApiKey(
  deps: Pick<AppDeps, 'db' | 'auth'>,
  userId: string,
  input: { name: string; expiresInDays?: number | undefined },
): Promise<ApiKeyDto & { key: string }> {
  const created = await deps.auth.api.createApiKey({
    body: {
      name: input.name,
      userId,
      ...(input.expiresInDays ? { expiresIn: input.expiresInDays * 86_400 } : {}),
    },
  });
  return {
    id: created.id,
    name: created.name ?? null,
    start: created.start ?? null,
    createdAt: created.createdAt,
    expiresAt: created.expiresAt ?? null,
    key: created.key,
  };
}

export async function revokeApiKey(
  deps: Pick<AppDeps, 'db'>,
  userId: string,
  id: string,
): Promise<void> {
  const deleted = await deps.db
    .delete(apikey)
    .where(and(eq(apikey.id, id), eq(apikey.referenceId, userId)))
    .returning({ id: apikey.id });
  if (deleted.length === 0) throw new NotFoundError();
}
