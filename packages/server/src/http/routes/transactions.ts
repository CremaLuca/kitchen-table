import { parseMinorUnits } from '@kitchen-table/domain';
import { narrowActor, parseOwnerFilter, resolveOwner } from '../../authz';
import type { AppDeps } from '../../context';
import { ValidationError } from '../../errors';
import { exportCsv } from '../../services/export';
import { importTransactions, MAX_IMPORT_BYTES, type ImportOptions } from '../../services/import';
import { notifyTransactionChanged, notifyTransactionCreated } from '../../services/notifications';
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
  OwnerInput,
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

const ImportQuery = z.object({
  ...OwnerInput,
  duplicates: z.enum(['skip', 'import']).optional().openapi({
    description: 'Rows identical to an existing transaction: skip (default) or import anyway',
  }),
});

const ImportEntitySchema = z.object({ owner: z.string(), name: z.string() });

const ImportReportSchema = z
  .object({
    dryRun: z.boolean(),
    created: z.number().int(),
    skipped: z.number().int(),
    failed: z.array(z.object({ row: z.number().int(), code: z.string(), message: z.string() })),
    entities: z.object({
      accounts: z.array(ImportEntitySchema),
      categories: z.array(ImportEntitySchema),
      currencies: z.array(ImportEntitySchema),
      tags: z.array(ImportEntitySchema),
    }),
  })
  .openapi('ImportReport', {
    description:
      'Row numbers are spreadsheet rows: the header is row 1. In a preview, counts and entities are what an import would do.',
  });

const importBody = {
  required: true,
  description: 'The CSV produced by the export',
  content: { 'text/csv': { schema: z.string() } },
} as const;

function importOptions(
  actor: Parameters<typeof resolveOwner>[0],
  query: z.infer<typeof ImportQuery>,
  dryRun: boolean,
): ImportOptions {
  return { owner: resolveOwner(actor, query), duplicates: query.duplicates ?? 'skip', dryRun };
}

async function readImportBody(c: {
  req: { header(name: string): string | undefined; text(): Promise<string> };
}): Promise<string> {
  const length = Number(c.req.header('content-length'));
  if (length > MAX_IMPORT_BYTES) {
    throw new ValidationError(
      'import_too_large',
      `The file is over ${MAX_IMPORT_BYTES / 2 ** 20} MB`,
    );
  }
  return c.req.text();
}

export function toInput(body: z.infer<typeof TransactionInputSchema>): TransactionInput {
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
      const chunks = exportCsv(deps, narrowActor(c.get('actor'), parseOwnerFilter(owners)), query);
      // Pull the header first so authorization and validation errors still become JSON errors.
      const first = await chunks.next();
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          if (!first.done) controller.enqueue(encoder.encode(first.value));
        },
        async pull(controller) {
          const next = await chunks.next();
          if (next.done) controller.close();
          else controller.enqueue(encoder.encode(next.value));
        },
        async cancel() {
          await chunks.return();
        },
      });
      return c.body(body, 200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="transactions.csv"',
      });
    },
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/transactions/import/preview',
      tags: ['Transactions'],
      security,
      summary: 'Preview a CSV import',
      description:
        'Dry run of the import: nothing is written, including accounts, categories, currencies and tags.',
      request: { query: ImportQuery, body: importBody },
      responses: { 200: json(ImportReportSchema, 'What the import would do'), ...writeErrors },
    }),
    async (c) => {
      const query = c.req.valid('query');
      const report = await importTransactions(
        deps,
        c.get('actor'),
        await readImportBody(c),
        importOptions(c.get('actor'), query, true),
      );
      return c.json(report, 200);
    },
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/transactions/import',
      tags: ['Transactions'],
      security,
      summary: 'Import transactions from CSV',
      description:
        'Reads the file produced by the export (max 5 MB, 10,000 rows). Valid rows are imported; failures are reported per row. Missing accounts, categories, currencies and tags are created.',
      request: { query: ImportQuery, body: importBody },
      responses: { 200: json(ImportReportSchema, 'What the import did'), ...writeErrors },
    }),
    async (c) => {
      const query = c.req.valid('query');
      const report = await importTransactions(
        deps,
        c.get('actor'),
        await readImportBody(c),
        importOptions(c.get('actor'), query, false),
      );
      return c.json(report, 200);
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
      const { dto, created, previous } = await upsertTransaction(
        deps,
        c.get('actor'),
        c.req.valid('param').id,
        toInput(c.req.valid('json')),
        c.req.valid('query').scope,
      );
      if (created) await notifyTransactionCreated(deps, c.get('actor'), dto);
      else await notifyTransactionChanged(deps, c.get('actor'), dto, previous);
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
        'Free text searches all fields. Keywords are prefixed with an underscore: _name, _note, _tag, _type, _account, _category, _amount, _date, _currency, _owner, e.g. `coffee _type: expense _amount: >=3 _date: 2026-10`.',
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
