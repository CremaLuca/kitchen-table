import { parseMinorUnits } from '@kitchen-table/domain';
import { narrowActor, parseOwnerFilter } from '../../authz';
import type { AppDeps } from '../../context';
import { exportCsv } from '../../services/export';
import { searchTransactions } from '../../services/search';
import {
  deleteTransaction,
  getTransaction,
  listTransactions,
  upsertTransaction,
  type TransactionInput,
} from '../../services/transactions';
import { json, lookupErrors, noContent, route, security, writeErrors, type App } from '../helpers';
import { serializeTransaction } from '../serialize';
import {
  LocalDateText,
  OwnersQuery,
  Page,
  ScopeSchema,
  TransactionInputSchema,
  TransactionPageSchema,
  TransactionSchema,
  Uuid,
  z,
} from '../schemas';

const big = (v: string | undefined) => (v === undefined ? undefined : parseMinorUnits(v));

function toInput(body: z.infer<typeof TransactionInputSchema>): TransactionInput {
  const common = {
    type: body.type,
    accountId: body.accountId,
    occurredAt: new Date(body.occurredAt),
    currency: body.currency,
    name: body.name,
    notes: body.notes,
    tags: body.tags,
    repeat: body.repeat,
    updatedAt: body.updatedAt,
  };
  switch (body.type) {
    case 'expense':
    case 'earning':
      return { ...common, amount: big(body.amount), categoryId: body.categoryId };
    case 'transfer':
      return {
        ...common,
        amount: big(body.amount),
        destinationAccountId: body.destinationAccountId,
        fee: big(body.fee),
      };
    case 'conversion':
      return {
        ...common,
        amount: big(body.amount),
        destinationCurrency: body.destinationCurrency,
        destinationAmount: big(body.destinationAmount),
        rate: body.rate,
      };
    case 'adjustment':
      return { ...common, amount: big(body.amount), targetBalance: big(body.targetBalance) };
  }
}

export function registerTransactions(app: App, deps: AppDeps): void {
  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/transactions',
      tags: ['Transactions'],
      security,
      summary: 'List transactions, newest first',
      request: {
        query: z.object({
          from: LocalDateText.optional(),
          to: LocalDateText.optional(),
          accountId: Uuid.optional(),
          type: z.enum(['expense', 'earning', 'transfer', 'conversion', 'adjustment']).optional(),
          ...OwnersQuery,
          ...Page,
        }),
      },
      responses: { 200: json(TransactionPageSchema, 'A page of transactions'), ...writeErrors },
    }),
    async (c) => {
      const { owners, ...query } = c.req.valid('query');
      const page = await listTransactions(
        deps,
        narrowActor(c.get('actor'), parseOwnerFilter(owners)),
        query,
      );
      return c.json(
        { items: page.items.map(serializeTransaction), nextCursor: page.nextCursor },
        200,
      );
    },
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/transactions/export.csv',
      tags: ['Transactions'],
      security,
      summary: 'Export transactions as CSV',
      request: {
        query: z.object({
          from: LocalDateText.optional(),
          to: LocalDateText.optional(),
          ...OwnersQuery,
        }),
      },
      responses: {
        200: { description: 'CSV file', content: { 'text/csv': { schema: z.string() } } },
        ...writeErrors,
      },
    }),
    async (c) => {
      const { owners, ...query } = c.req.valid('query');
      const csv = await exportCsv(
        deps,
        narrowActor(c.get('actor'), parseOwnerFilter(owners)),
        query,
      );
      return c.body(csv, 200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="transactions.csv"',
      });
    },
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/transactions/{id}',
      tags: ['Transactions'],
      security,
      request: { params: z.object({ id: Uuid }) },
      responses: { 200: json(TransactionSchema, 'The transaction'), ...lookupErrors },
    }),
    async (c) =>
      c.json(
        serializeTransaction(await getTransaction(deps, c.get('actor'), c.req.valid('param').id)),
        200,
      ),
  );

  app.openapi(
    route({
      method: 'put',
      path: '/api/v1/transactions/{id}',
      tags: ['Transactions'],
      security,
      summary: 'Create or update a transaction by client-generated id',
      description:
        'Idempotent: repeating an identical request succeeds. Changing an existing transaction requires the updatedAt you last read, otherwise 409. For a repeating transaction `scope` (default this) selects the occurrences changed.',
      request: {
        params: z.object({ id: Uuid }),
        query: z.object({ scope: ScopeSchema.optional() }),
        body: {
          required: true,
          content: { 'application/json': { schema: TransactionInputSchema } },
        },
      },
      responses: { 200: json(TransactionSchema, 'The transaction'), ...writeErrors },
    }),
    async (c) => {
      const { dto } = await upsertTransaction(
        deps,
        c.get('actor'),
        c.req.valid('param').id,
        toInput(c.req.valid('json')),
        c.req.valid('query').scope,
      );
      return c.json(serializeTransaction(dto), 200);
    },
  );

  app.openapi(
    route({
      method: 'delete',
      path: '/api/v1/transactions/{id}',
      tags: ['Transactions'],
      security,
      summary: 'Delete a transaction',
      description:
        'For a repeating transaction `scope` (default this) deletes: this = skip the occurrence, future = it and later ones, all = the series. Detached occurrences survive future/all.',
      request: {
        params: z.object({ id: Uuid }),
        query: z.object({ scope: ScopeSchema.optional() }),
      },
      responses: { 204: noContent, ...lookupErrors },
    }),
    async (c) => {
      await deleteTransaction(
        deps,
        c.get('actor'),
        c.req.valid('param').id,
        c.req.valid('query').scope,
      );
      return c.body(null, 204);
    },
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/search',
      tags: ['Search'],
      security,
      summary: 'Search transactions of non-hidden accounts',
      description:
        'Free text searches all fields. Keywords: name, note, tag, type, account, category, amount, date, currency, e.g. `coffee type: expense amount: >=3 date: 2026-10`.',
      request: { query: z.object({ q: z.string().max(500), ...OwnersQuery, ...Page }) },
      responses: { 200: json(TransactionPageSchema, 'A page of matches'), ...writeErrors },
    }),
    async (c) => {
      const { owners, ...query } = c.req.valid('query');
      const page = await searchTransactions(
        deps,
        narrowActor(c.get('actor'), parseOwnerFilter(owners)),
        query,
      );
      return c.json(
        { items: page.items.map(serializeTransaction), nextCursor: page.nextCursor },
        200,
      );
    },
  );
}
