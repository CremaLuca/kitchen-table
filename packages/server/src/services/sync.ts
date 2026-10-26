import { eq } from 'drizzle-orm';
import type { Actor } from '../authz';
import type { AppDeps } from '../context';
import { transactions } from '../db/schema';
import { ConflictError, toAppError, type AppError } from '../errors';
import { loadAccount } from './accounts';
import { notifyTransactionChanged, notifyTransactionCreated } from './notifications';
import type { Scope } from './series';
import {
  deleteTransaction,
  getTransaction,
  upsertTransaction,
  type TransactionDto,
  type TransactionInput,
} from './transactions';

export interface SyncOperation {
  id: string;
  /** When the change was made on the device. */
  clientUpdatedAt: Date;
  scope?: Scope | undefined;
  /** The create or edit to apply; absent for a delete. */
  input?: TransactionInput | undefined;
  /** Delete: `updatedAt` the device last read; absent when the device never saw a stored version. */
  baseUpdatedAt?: Date | undefined;
}

export type SyncStatus = 'created' | 'updated' | 'deleted' | 'superseded' | 'conflict' | 'rejected';

export interface SyncResult {
  id: string;
  status: SyncStatus;
  /** The stored transaction after the operation (the current one when superseded or in conflict). */
  dto: TransactionDto | null;
  error: { code: string; message: string } | null;
}

/**
 * Replays transaction writes and deletes made offline, in order.
 * A write based on an outdated version is resolved last-write-wins by `clientUpdatedAt` on group
 * transactions; on personal ones it is reported as a conflict and left to the user.
 */
export async function syncTransactions(
  deps: AppDeps,
  actor: Actor,
  operations: SyncOperation[],
): Promise<SyncResult[]> {
  const results: SyncResult[] = [];
  for (const op of operations) {
    results.push(await applyOperation(deps, actor, op));
  }
  return results;
}

async function applyDelete(deps: AppDeps, actor: Actor, op: SyncOperation): Promise<SyncResult> {
  try {
    const [row] = await deps.db.select().from(transactions).where(eq(transactions.id, op.id));
    // Already gone (deleted elsewhere, or a create that never reached the server).
    if (!row || row.skipped) return { id: op.id, status: 'deleted', dto: null, error: null };
    const account = await loadAccount(deps, actor, row.accountId, 'write');
    const stale = op.baseUpdatedAt && op.baseUpdatedAt.getTime() !== row.updatedAt.getTime();
    if (stale) {
      const dto = await getTransaction(deps, actor, op.id).catch(() => null);
      if (account.ownerType !== 'group') {
        const error = { code: 'conflict', message: 'Changed elsewhere since it was last read' };
        return { id: op.id, status: 'conflict', dto, error };
      }
      if (op.clientUpdatedAt.getTime() < row.updatedAt.getTime()) {
        return { id: op.id, status: 'superseded', dto, error: null };
      }
    }
    await deleteTransaction(deps, actor, op.id, op.scope);
    return { id: op.id, status: 'deleted', dto: null, error: null };
  } catch (err) {
    return { id: op.id, status: 'rejected', dto: null, error: toError(toAppError(err)) };
  }
}

async function applyOperation(deps: AppDeps, actor: Actor, op: SyncOperation): Promise<SyncResult> {
  if (!op.input) return applyDelete(deps, actor, op);
  const current = async () => getTransaction(deps, actor, op.id).catch(() => null);
  try {
    let input = op.input;
    for (let attempt = 0; ; attempt += 1) {
      try {
        const { dto, created, previous } = await upsertTransaction(
          deps,
          actor,
          op.id,
          input,
          op.scope,
        );
        if (created) await notifyTransactionCreated(deps, actor, dto);
        else await notifyTransactionChanged(deps, actor, dto, previous);
        return { id: op.id, status: created ? 'created' : 'updated', dto, error: null };
      } catch (err) {
        if (!(err instanceof ConflictError) || err.code !== 'conflict' || attempt > 0) throw err;
        const [row] = await deps.db.select().from(transactions).where(eq(transactions.id, op.id));
        const account = row && (await loadAccount(deps, actor, row.accountId, 'read'));
        if (!row || !account || account.ownerType !== 'group') {
          return { id: op.id, status: 'conflict', dto: await current(), error: toError(err) };
        }
        if (op.clientUpdatedAt.getTime() < row.updatedAt.getTime()) {
          return { id: op.id, status: 'superseded', dto: await current(), error: null };
        }
        input = { ...input, updatedAt: row.updatedAt.toISOString() };
      }
    }
  } catch (err) {
    const app = toAppError(err);
    return { id: op.id, status: 'rejected', dto: null, error: toError(app) };
  }
}

const toError = (err: AppError) => ({ code: err.code, message: err.message });
