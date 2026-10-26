import { parseMinorUnits } from '@kitchen-table/domain';
import { listAccounts, upsertAccount, deleteAccount } from '../../services/accounts';
import { deleteCategory, listCategories, upsertCategory } from '../../services/categories';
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
  Uuid,
  z,
} from '../schemas';

const userOwner = (userId: string) => ({ ownerType: 'user' as const, ownerId: userId });

export function registerReference(app: App, deps: AppDeps): void {
  // Currencies
  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/currencies',
      tags: ['Currencies'],
      security,
      responses: {
        200: json(z.array(CurrencySchema), 'Currencies visible to you'),
        ...lookupErrors,
      },
    }),
    async (c) => {
      const rows = await listCurrencies(deps, c.get('actor'));
      return c.json(rows.map(serializeCurrency), 200);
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
      const row = await upsertCurrency(
        deps,
        actor,
        userOwner(actor.userId),
        code,
        c.req.valid('json'),
      );
      return c.json(serializeCurrency(row), 200);
    },
  );

  app.openapi(
    route({
      method: 'delete',
      path: '/api/v1/currencies/{code}',
      tags: ['Currencies'],
      security,
      request: { params: z.object({ code: z.string() }) },
      responses: { 204: noContent, ...writeErrors },
    }),
    async (c) => {
      const actor = c.get('actor');
      await deleteCurrency(deps, actor, userOwner(actor.userId), c.req.valid('param').code);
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
      responses: {
        200: json(z.array(CategorySchema), 'Categories visible to you'),
        ...lookupErrors,
      },
    }),
    async (c) => c.json((await listCategories(deps, c.get('actor'))).map(serializeCategory), 200),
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
      const row = await upsertCategory(
        deps,
        actor,
        userOwner(actor.userId),
        c.req.valid('param').id,
        c.req.valid('json'),
      );
      return c.json(serializeCategory(row), 200);
    },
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
      responses: { 200: json(z.array(AccountSchema), 'Accounts visible to you'), ...lookupErrors },
    }),
    async (c) => c.json((await listAccounts(deps, c.get('actor'))).map(serializeAccount), 200),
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
        userOwner(actor.userId),
        c.req.valid('param').id,
        {
          ...body,
          initialBalance:
            body.initialBalance === undefined ? undefined : parseMinorUnits(body.initialBalance),
        },
      );
      return c.json(serializeAccount(row), 200);
    },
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
        'Distinct values from data you can read, prefix-matched on `q`. `accountType` also returns the built-in types.',
      request: {
        query: z.object({
          kind: z.enum(['name', 'tag', 'accountType']),
          q: z.string().max(100).optional(),
        }),
      },
      responses: { 200: json(z.array(z.string()), 'Matching values'), ...authErrors },
    }),
    async (c) => {
      const { kind, q } = c.req.valid('query');
      return c.json(await suggest(deps, c.get('actor'), kind, q), 200);
    },
  );
}
