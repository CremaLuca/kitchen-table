import { parseMinorUnits } from '@kitchen-table/domain';
import { narrowActor, parseOwnerFilter, resolveOwner } from '../../authz';
import {
  accountTransactionCount,
  listAccounts,
  upsertAccount,
  deleteAccount,
} from '../../services/accounts';
import {
  categoryUsage,
  deleteCategory,
  listCategories,
  reorderCategories,
  upsertCategory,
} from '../../services/categories';
import { deleteCurrency, listCurrencies, upsertCurrency } from '../../services/currencies';
import { suggest } from '../../services/suggestions';
import type { AppDeps } from '../../context';
import {
  authErrors,
  json,
  lookupErrors,
  noContent,
  route,
  security,
  writeErrors,
  type App,
} from '../helpers';
import { serializeAccount, serializeCategory, serializeCurrency } from '../serialize';
import {
  AccountSchema,
  CategorySchema,
  CurrencyCode,
  CurrencySchema,
  Instant,
  MinorUnits,
  OwnerInput,
  OwnerQuerySchema,
  OwnersQuery,
  Uuid,
  z,
} from '../schemas';

export function registerReference(app: App, deps: AppDeps): void {
  // Currencies
  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/currencies',
      tags: ['Currencies'],
      security,
      request: { query: z.object(OwnersQuery) },
      responses: {
        200: json(z.array(CurrencySchema), 'Currencies visible to you'),
        ...lookupErrors,
      },
    }),
    async (c) => {
      const actor = c.get('actor');
      const rows = await listCurrencies(
        deps,
        narrowActor(actor, parseOwnerFilter(c.req.valid('query').owners)),
      );
      return c.json(
        rows.map((r) => serializeCurrency(r, actor)),
        200,
      );
    },
  );

  app.openapi(
    route({
      method: 'put',
      path: '/api/v1/currencies/{code}',
      tags: ['Currencies'],
      security,
      summary: 'Create or update a currency (custom currencies and precision)',
      description:
        'Precision cannot change once the currency is used by an account or transaction.',
      request: {
        params: z.object({ code: z.string() }),
        body: {
          required: true,
          content: {
            'application/json': {
              schema: z.object({
                ...OwnerInput,
                name: z.string().min(1).max(100),
                precision: z.number().int().min(0).max(18),
                updatedAt: Instant.optional(),
              }),
            },
          },
        },
      },
      responses: { 200: json(CurrencySchema, 'The currency'), ...writeErrors },
    }),
    async (c) => {
      const actor = c.get('actor');
      const { code } = c.req.valid('param');
      const body = c.req.valid('json');
      const row = await upsertCurrency(deps, actor, resolveOwner(actor, body), code, body);
      return c.json(serializeCurrency(row, actor), 200);
    },
  );

  app.openapi(
    route({
      method: 'delete',
      path: '/api/v1/currencies/{code}',
      tags: ['Currencies'],
      security,
      request: { params: z.object({ code: z.string() }), query: OwnerQuerySchema },
      responses: { 204: noContent, ...writeErrors },
    }),
    async (c) => {
      const actor = c.get('actor');
      await deleteCurrency(
        deps,
        actor,
        resolveOwner(actor, c.req.valid('query')),
        c.req.valid('param').code,
      );
      return c.body(null, 204);
    },
  );

  // Categories
  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/categories',
      tags: ['Categories'],
      security,
      request: { query: z.object(OwnersQuery) },
      responses: {
        200: json(z.array(CategorySchema), 'Categories visible to you'),
        ...lookupErrors,
      },
    }),
    async (c) => {
      const actor = c.get('actor');
      const rows = await listCategories(
        deps,
        narrowActor(actor, parseOwnerFilter(c.req.valid('query').owners)),
      );
      return c.json(
        rows.map((r) => serializeCategory(r, actor)),
        200,
      );
    },
  );

  app.openapi(
    route({
      method: 'put',
      path: '/api/v1/categories/{id}',
      tags: ['Categories'],
      security,
      summary: 'Create or update a category by client-generated id',
      request: {
        params: z.object({ id: Uuid }),
        body: {
          required: true,
          content: {
            'application/json': {
              schema: z.object({
                ...OwnerInput,
                kind: z.enum(['expense', 'earning']),
                name: z.string().min(1).max(100),
                parentId: Uuid.nullish(),
                updatedAt: Instant.optional(),
              }),
            },
          },
        },
      },
      responses: { 200: json(CategorySchema, 'The category'), ...writeErrors },
    }),
    async (c) => {
      const actor = c.get('actor');
      const body = c.req.valid('json');
      const row = await upsertCategory(
        deps,
        actor,
        resolveOwner(actor, body),
        c.req.valid('param').id,
        body,
      );
      return c.json(serializeCategory(row, actor), 200);
    },
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/categories/reorder',
      tags: ['Categories'],
      security,
      summary: 'Set the manual order of sibling categories',
      description:
        'ids must list exactly the categories of one kind under one parent (or the top level), in the wanted order. Requires manage permission.',
      request: {
        body: {
          required: true,
          content: {
            'application/json': {
              schema: z.object({
                ...OwnerInput,
                kind: z.enum(['expense', 'earning']),
                parentId: Uuid.nullish(),
                ids: z.array(Uuid).max(500),
              }),
            },
          },
        },
      },
      responses: { 204: noContent, ...writeErrors },
    }),
    async (c) => {
      const actor = c.get('actor');
      const body = c.req.valid('json');
      await reorderCategories(deps, actor, resolveOwner(actor, body), body);
      return c.body(null, 204);
    },
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/categories/{id}/usage',
      tags: ['Categories'],
      security,
      summary: 'What blocks deleting the category',
      request: { params: z.object({ id: Uuid }) },
      responses: {
        200: json(
          z.object({
            transactionCount: z.number().int().min(0),
            seriesCount: z.number().int().min(0).openapi({
              description: 'Repeating transactions whose template uses the category',
            }),
          }),
          'Usage counts',
        ),
        ...lookupErrors,
      },
    }),
    async (c) => c.json(await categoryUsage(deps, c.get('actor'), c.req.valid('param').id), 200),
  );

  app.openapi(
    route({
      method: 'delete',
      path: '/api/v1/categories/{id}',
      tags: ['Categories'],
      security,
      description: 'Fails with 409 when the category has transactions or sub-categories.',
      request: { params: z.object({ id: Uuid }) },
      responses: { 204: noContent, ...writeErrors },
    }),
    async (c) => {
      await deleteCategory(deps, c.get('actor'), c.req.valid('param').id);
      return c.body(null, 204);
    },
  );

  // Accounts
  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/accounts',
      tags: ['Accounts'],
      security,
      request: { query: z.object(OwnersQuery) },
      responses: { 200: json(z.array(AccountSchema), 'Accounts visible to you'), ...lookupErrors },
    }),
    async (c) => {
      const actor = c.get('actor');
      const rows = await listAccounts(
        deps,
        narrowActor(actor, parseOwnerFilter(c.req.valid('query').owners)),
      );
      return c.json(
        rows.map((r) => serializeAccount(r, actor)),
        200,
      );
    },
  );

  app.openapi(
    route({
      method: 'put',
      path: '/api/v1/accounts/{id}',
      tags: ['Accounts'],
      security,
      summary: 'Create or update an account by client-generated id',
      request: {
        params: z.object({ id: Uuid }),
        body: {
          required: true,
          content: {
            'application/json': {
              schema: z.object({
                ...OwnerInput,
                name: z.string().min(1).max(100),
                type: z.string().min(1).max(50),
                description: z.string().max(1000).nullish(),
                defaultCurrency: CurrencyCode,
                hidden: z.boolean().optional(),
                initialBalance: MinorUnits.optional().openapi({
                  description:
                    'Only when creating: recorded as a balance adjustment in the default currency',
                }),
                updatedAt: Instant.optional(),
              }),
            },
          },
        },
      },
      responses: { 200: json(AccountSchema, 'The account'), ...writeErrors },
    }),
    async (c) => {
      const actor = c.get('actor');
      const body = c.req.valid('json');
      const row = await upsertAccount(
        deps,
        actor,
        resolveOwner(actor, body),
        c.req.valid('param').id,
        {
          ...body,
          initialBalance:
            body.initialBalance === undefined ? undefined : parseMinorUnits(body.initialBalance),
        },
      );
      return c.json(serializeAccount(row, actor), 200);
    },
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/accounts/{id}/usage',
      tags: ['Accounts'],
      security,
      summary: 'How many transactions deleting the account would remove',
      request: { params: z.object({ id: Uuid }) },
      responses: {
        200: json(z.object({ transactionCount: z.number().int().min(0) }), 'Usage counts'),
        ...lookupErrors,
      },
    }),
    async (c) =>
      c.json(
        {
          transactionCount: await accountTransactionCount(
            deps,
            c.get('actor'),
            c.req.valid('param').id,
          ),
        },
        200,
      ),
  );

  app.openapi(
    route({
      method: 'delete',
      path: '/api/v1/accounts/{id}',
      tags: ['Accounts'],
      security,
      description:
        'Permanently deletes the account and every transaction that touches it, including transfers to or from it. There is no undo.',
      request: { params: z.object({ id: Uuid }) },
      responses: { 204: noContent, ...writeErrors },
    }),
    async (c) => {
      await deleteAccount(deps, c.get('actor'), c.req.valid('param').id);
      return c.body(null, 204);
    },
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/suggestions',
      tags: ['Suggestions'],
      security,
      summary: 'Autocomplete values for transaction names, tags and account types',
      description:
        'Distinct values from data you can read, prefix-matched on `q`. `accountType` returns the built-in type keys plus custom types in use.',
      request: {
        query: z.object({
          kind: z.enum(['name', 'tag', 'accountType']),
          q: z.string().max(100).optional(),
          exclude: z
            .string()
            .max(2000)
            .optional()
            .describe('Comma-separated values to leave out; applies to `tag` only.'),
          ...OwnersQuery,
        }),
      },
      responses: { 200: json(z.array(z.string()), 'Matching values'), ...authErrors },
    }),
    async (c) => {
      const { kind, q, exclude, owners } = c.req.valid('query');
      const excluded = exclude ? exclude.split(',').filter(Boolean) : [];
      return c.json(
        await suggest(
          deps,
          narrowActor(c.get('actor'), parseOwnerFilter(owners)),
          kind,
          q,
          excluded,
        ),
        200,
      );
    },
  );
}
