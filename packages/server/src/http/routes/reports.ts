import {
  parseMinorUnits,
  parseLocalDate,
  FEES_KEY,
  type CategoryTotal,
} from '@kitchen-table/domain';
import type { AppDeps } from '../../context';
import { capabilitiesOf, narrowActor, parseOwnerFilter, resolveOwner, type Actor } from '../../authz';
import { deleteBudget, getBudget, getBudgetStatus, putBudget } from '../../services/budgets';
import { getBalances, getCalendar, getStatistics, getStatisticsTransactions, toAmountList } from '../../services/reports';
import { json, lookupErrors, noContent, route, security, writeErrors, type App } from '../helpers';
import { amounts, serializeTransaction } from '../serialize';
import {
  AmountSchema,
  CapabilitiesSchema,
  CurrencyCode,
  Instant,
  LocalDateText,
  MinorUnits,
  MonthText,
  OwnerQuerySchema,
  OwnersQuery,
  OwnerTypeSchema,
  PositiveMinorUnits,
  TransactionSchema,
  Uuid,
  z,
} from '../schemas';

const BalanceSchema = z.object({
  currency: CurrencyCode,
  precision: z
    .number()
    .int()
    .optional()
    .openapi({ description: 'Only when owners disagree on the precision of this code' }),
  current: MinorUnits,
  projected: MinorUnits,
});

const BalancesSchema = z
  .object({
    asOf: LocalDateText,
    accounts: z.array(z.object({ accountId: Uuid, balances: z.array(BalanceSchema) })),
    netWorth: z
      .array(BalanceSchema)
      .openapi({ description: 'One total per currency; hidden accounts included' }),
  })
  .openapi('Balances');

const CalendarCellSchema = z.object({
  date: LocalDateText,
  inMonth: z.boolean(),
  isToday: z.boolean(),
  earnings: z.array(AmountSchema),
  expenses: z.array(AmountSchema),
  net: z.array(AmountSchema),
});

const CalendarSchema = z
  .object({
    year: z.number().int(),
    month: z.number().int(),
    firstWeekday: z.number().int(),
    timezone: z.string(),
    weeks: z.array(z.array(CalendarCellSchema)).openapi({ description: 'Six rows of seven days' }),
    totals: z.object({
      earnings: z.array(AmountSchema),
      expenses: z.array(AmountSchema),
      net: z.array(AmountSchema),
    }),
  })
  .openapi('Calendar');

const BudgetItemSchema = z.object({
  categoryId: Uuid.nullable().openapi({ description: 'null = global budget over all categories' }),
  currency: CurrencyCode,
  amount: PositiveMinorUnits,
});

const BudgetSchema = z
  .object({
    ownerType: OwnerTypeSchema,
    ownerId: z.string(),
    periodicity: z.enum(['monthly', 'yearly']),
    accountIds: z.array(Uuid).nullable().openapi({ description: 'null = all non-hidden accounts' }),
    items: z.array(BudgetItemSchema),
    capabilities: CapabilitiesSchema,
    createdAt: Instant,
    updatedAt: Instant,
  })
  .openapi('Budget');

const BudgetInputSchema = z
  .object({
    periodicity: z.enum(['monthly', 'yearly']),
    accountIds: z.array(Uuid).nullish(),
    items: z.array(BudgetItemSchema).max(500),
    updatedAt: Instant.optional(),
  })
  .openapi('BudgetInput');

const BudgetStatusSchema = z
  .object({
    periodicity: z.enum(['monthly', 'yearly']),
    today: LocalDateText,
    periodStart: LocalDateText,
    periodEnd: LocalDateText,
    rows: z.array(
      z.object({
        categoryId: Uuid.nullable(),
        parentId: Uuid.nullable(),
        currency: CurrencyCode,
        budget: MinorUnits,
        spent: MinorUnits,
        remaining: MinorUnits,
        status: z.enum(['green', 'orange', 'red']),
        fill: z
          .number()
          .min(0)
          .max(1)
          .openapi({ description: 'Filled share of the bar; budget marker is at 0.75' }),
      }),
    ),
  })
  .openapi('BudgetStatus');

const CategoryTotalSchema = z.object({
  categoryId: Uuid.nullable().openapi({ description: 'null = uncategorized' }),
  total: MinorUnits,
  children: z.array(z.object({ categoryId: Uuid, total: MinorUnits })),
});

const StatisticsSchema = z
  .object({
    currency: CurrencyCode,
    precision: z.number().int().optional(),
    from: LocalDateText,
    to: LocalDateText,
    earnings: z.array(CategoryTotalSchema),
    expenses: z
      .array(CategoryTotalSchema)
      .openapi({ description: 'Transfer fees appear under the Fees category' }),
  })
  .openapi('Statistics');

export function registerReports(app: App, deps: AppDeps): void {
  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/balances',
      tags: ['Balances'],
      security,
      summary: 'Current and projected balances per account and currency',
      description:
        'Current counts transactions up to now; projected up to the end of `asOf` in your timezone.',
      request: { query: z.object({ asOf: LocalDateText.optional(), ...OwnersQuery }) },
      responses: { 200: json(BalancesSchema, 'Balances'), ...writeErrors },
    }),
    async (c) => {
      const { asOf, owners } = c.req.valid('query');
      if (asOf) parseLocalDate(asOf);
      const r = await getBalances(
        deps,
        narrowActor(c.get('actor'), parseOwnerFilter(owners)),
        asOf,
      );
      const row = (b: { currency: string; precision?: number; current: bigint; projected: bigint }) => ({
        currency: b.currency,
        ...(b.precision === undefined ? {} : { precision: b.precision }),
        current: b.current.toString(),
        projected: b.projected.toString(),
      });
      return c.json(
        {
          asOf: r.asOf,
          accounts: r.accounts.map((a) => ({
            accountId: a.accountId,
            balances: a.balances.map(row),
          })),
          netWorth: r.netWorth.map(row),
        },
        200,
      );
    },
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/calendar',
      tags: ['Calendar'],
      security,
      summary: 'Monthly calendar grid with daily earning/expense sums',
      request: { query: z.object({ month: MonthText, ...OwnersQuery }) },
      responses: { 200: json(CalendarSchema, 'The month'), ...writeErrors },
    }),
    async (c) => {
      const { month: ym, owners } = c.req.valid('query');
      const [year, month] = ym.split('-').map(Number) as [number, number];
      const cal = await getCalendar(
        deps,
        narrowActor(c.get('actor'), parseOwnerFilter(owners)),
        year,
        month,
      );
      const list = (r: Record<string, bigint>) => amounts(toAmountList(r, cal.keys));
      return c.json(
        {
          year: cal.year,
          month: cal.month,
          firstWeekday: cal.firstWeekday,
          timezone: cal.timezone,
          weeks: cal.weeks.map((w) =>
            w.map((d) => ({
              date: d.date,
              inMonth: d.inMonth,
              isToday: d.isToday,
              earnings: list(d.earnings),
              expenses: list(d.expenses),
              net: list(d.net),
            })),
          ),
          totals: {
            earnings: list(cal.totals.earnings),
            expenses: list(cal.totals.expenses),
            net: list(cal.totals.net),
          },
        },
        200,
      );
    },
  );

  const budgetOut = (b: Awaited<ReturnType<typeof getBudget>>, actor: Actor) => ({
    ownerType: b.ownerType,
    ownerId: b.ownerId,
    periodicity: b.periodicity,
    accountIds: b.accountIds,
    items: b.items.map((i) => ({ ...i, amount: i.amount.toString() })),
    capabilities: capabilitiesOf(actor, b),
    createdAt: b.createdAt.toISOString(),
    updatedAt: b.updatedAt.toISOString(),
  });

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/budget',
      tags: ['Budget'],
      security,
      summary: 'The budget of yourself or of a group (one per owner)',
      request: { query: OwnerQuerySchema },
      responses: { 200: json(BudgetSchema, 'The budget'), ...lookupErrors },
    }),
    async (c) => {
      const actor = c.get('actor');
      const owner = resolveOwner(actor, c.req.valid('query'));
      return c.json(budgetOut(await getBudget(deps, actor, owner), actor), 200);
    },
  );

  app.openapi(
    route({
      method: 'put',
      path: '/api/v1/budget',
      tags: ['Budget'],
      security,
      summary: 'Create or replace the budget of yourself or of a group',
      description:
        'Sub-category amounts must not exceed their parent category in the same currency.',
      request: {
        query: OwnerQuerySchema,
        body: { required: true, content: { 'application/json': { schema: BudgetInputSchema } } },
      },
      responses: { 200: json(BudgetSchema, 'The budget'), ...writeErrors },
    }),
    async (c) => {
      const actor = c.get('actor');
      const body = c.req.valid('json');
      const owner = resolveOwner(actor, c.req.valid('query'));
      const dto = await putBudget(deps, actor, owner, {
        ...body,
        items: body.items.map((i) => ({ ...i, amount: parseMinorUnits(i.amount) })),
      });
      return c.json(budgetOut(dto, actor), 200);
    },
  );

  app.openapi(
    route({
      method: 'delete',
      path: '/api/v1/budget',
      tags: ['Budget'],
      security,
      request: { query: OwnerQuerySchema },
      responses: { 204: noContent, ...lookupErrors },
    }),
    async (c) => {
      const actor = c.get('actor');
      await deleteBudget(deps, actor, resolveOwner(actor, c.req.valid('query')));
      return c.body(null, 204);
    },
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/budget/status',
      tags: ['Budget'],
      security,
      summary: 'Spending against the budget for the period containing `date`',
      description:
        'Days after today are excluded; all of today counts. Bar status: green below budget, orange up to budget x 1.3333, red above.',
      request: { query: OwnerQuerySchema.extend({ date: LocalDateText.optional() }) },
      responses: { 200: json(BudgetStatusSchema, 'Budget rows'), ...writeErrors },
    }),
    async (c) => {
      const actor = c.get('actor');
      const { date, ...ref } = c.req.valid('query');
      if (date) parseLocalDate(date);
      const s = await getBudgetStatus(deps, actor, resolveOwner(actor, ref), date);
      return c.json(
        {
          periodicity: s.periodicity,
          today: s.today,
          periodStart: s.periodStart,
          periodEnd: s.periodEnd,
          rows: s.rows.map((r) => ({
            ...r,
            budget: r.budget.toString(),
            spent: r.spent.toString(),
            remaining: r.remaining.toString(),
          })),
        },
        200,
      );
    },
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/statistics',
      tags: ['Statistics'],
      security,
      summary: 'Earnings and expenses by category for one currency',
      description:
        'Defaults to the current month up to today. Balance adjustments are excluded; transfer fees are included under Fees.',
      request: {
        query: z.object({
          currency: CurrencyCode,
          precision: z.coerce
            .number()
            .int()
            .min(0)
            .max(18)
            .optional()
            .openapi({
              description:
                'Only needed when owners define the code with different precisions; the lowest is used by default',
            }),
          from: LocalDateText.optional(),
          to: LocalDateText.optional(),
          ...OwnersQuery,
        }),
      },
      responses: { 200: json(StatisticsSchema, 'Category totals'), ...writeErrors },
    }),
    async (c) => {
      const { owners, ...q } = c.req.valid('query');
      if (q.from) parseLocalDate(q.from);
      if (q.to) parseLocalDate(q.to);
      const r = await getStatistics(deps, narrowActor(c.get('actor'), parseOwnerFilter(owners)), q);
      const out = (list: CategoryTotal[]) =>
        list.map((t) => ({
          categoryId: t.key === FEES_KEY ? r.feesCategoryId : t.key,
          total: t.total.toString(),
          children: t.children.map((k) => ({ categoryId: k.key, total: k.total.toString() })),
        }));
      return c.json(
        {
          currency: r.currency,
          ...(r.precision === undefined ? {} : { precision: r.precision }),
          from: r.from,
          to: r.to,
          earnings: out(r.stats.earnings),
          expenses: out(r.stats.expenses),
        },
        200,
      );
    },
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/statistics/transactions',
      tags: ['Statistics'],
      security,
      summary: 'Transactions behind one statistics row, newest first',
      description:
        'Same filters as `/statistics`. A top-level `categoryId` includes its sub-categories, a sub-category only itself; omit it for uncategorized. For transfers the row shows the transfer, though only its fee counts in the total.',
      request: {
        query: z.object({
          currency: CurrencyCode,
          precision: z.coerce.number().int().min(0).max(18).optional(),
          from: LocalDateText.optional(),
          to: LocalDateText.optional(),
          kind: z.enum(['expense', 'earning']),
          categoryId: Uuid.optional(),
          ...OwnersQuery,
        }),
      },
      responses: {
        200: json(
          z.object({ items: z.array(TransactionSchema) }).openapi('StatisticsTransactions'),
          'The transactions',
        ),
        ...writeErrors,
      },
    }),
    async (c) => {
      const { owners, ...q } = c.req.valid('query');
      if (q.from) parseLocalDate(q.from);
      if (q.to) parseLocalDate(q.to);
      const items = await getStatisticsTransactions(
        deps,
        narrowActor(c.get('actor'), parseOwnerFilter(owners)),
        q,
      );
      return c.json({ items: items.map(serializeTransaction) }, 200);
    },
  );
}
