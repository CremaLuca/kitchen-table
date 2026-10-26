import type { AppDeps } from '../../context';
import { syncTransactions } from '../../services/sync';
import { json, route, security, writeErrors, type App } from '../helpers';
import { serializeTransaction } from '../serialize';
import {
  Instant,
  ScopeSchema,
  TransactionInputSchema,
  TransactionSchema,
  Uuid,
  z,
} from '../schemas';
import { toInput } from './transactions';

const OperationSchema = z
  .object({
    id: Uuid,
    clientUpdatedAt: Instant.openapi({ description: 'When the change was made on the device' }),
    scope: ScopeSchema.optional(),
    transaction: TransactionInputSchema.optional().openapi({
      description: 'The create or edit to apply; omit together with `delete: true` to delete',
    }),
    delete: z.literal(true).optional().openapi({ description: 'Delete the transaction' }),
    baseUpdatedAt: Instant.optional().openapi({
      description: 'Delete only: updatedAt the device last read; omit when it never saw a stored version',
    }),
  })
  .refine((op) => (op.transaction === undefined) === (op.delete === true), {
    message: 'Send either a transaction or delete: true',
  })
  .openapi('SyncOperation');

const ResultSchema = z
  .object({
    id: Uuid,
    status: z.enum(['created', 'updated', 'deleted', 'superseded', 'conflict', 'rejected']).openapi({
      description:
        'deleted: removed, or already gone. superseded: a newer change to a group transaction exists and was kept. conflict: a personal transaction changed elsewhere; nothing was applied.',
    }),
    transaction: TransactionSchema.nullable().openapi({
      description: 'The stored transaction (the current one when superseded or in conflict)',
    }),
    error: z.object({ code: z.string(), message: z.string() }).nullable(),
  })
  .openapi('SyncResult');

export function registerSync(app: App, deps: AppDeps): void {
  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/sync/transactions',
      tags: ['Sync'],
      security,
      summary: 'Replay transaction creates, edits and deletes made offline',
      description:
        'Operations run in order and are idempotent by transaction id. A write or delete based on an outdated version wins on group transactions when its `clientUpdatedAt` is newer than the stored change (last write wins); on personal transactions it is reported as a conflict.',
      request: {
        body: {
          required: true,
          content: {
            'application/json': {
              schema: z.object({ operations: z.array(OperationSchema).min(1).max(100) }),
            },
          },
        },
      },
      responses: {
        200: json(z.object({ results: z.array(ResultSchema) }), 'One result per operation'),
        ...writeErrors,
      },
    }),
    async (c) => {
      const { operations } = c.req.valid('json');
      const results = await syncTransactions(
        deps,
        c.get('actor'),
        operations.map((op) => ({
          id: op.id,
          clientUpdatedAt: new Date(op.clientUpdatedAt),
          scope: op.scope,
          ...(op.transaction ? { input: toInput(op.transaction) } : {}),
          ...(op.baseUpdatedAt ? { baseUpdatedAt: new Date(op.baseUpdatedAt) } : {}),
        })),
      );
      return c.json(
        {
          results: results.map((r) => ({
            id: r.id,
            status: r.status,
            transaction: r.dto ? serializeTransaction(r.dto) : null,
            error: r.error,
          })),
        },
        200,
      );
    },
  );
}
