import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { user } from './auth-schema';

/** Minor-unit money, `numeric(38,0)` in the database and bigint in code. */
export const money = customType<{ data: bigint; driverData: string }>({
  dataType: () => 'numeric(38,0)',
  toDriver: (v) => v.toString(),
  fromDriver: (v) => BigInt(String(v)),
});

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const createdAt = () => tstz('created_at').notNull().defaultNow();
const updatedAt = () => tstz('updated_at').notNull().defaultNow();

export const OWNER_TYPES = ['user', 'group'] as const;
export type OwnerType = (typeof OWNER_TYPES)[number];

/** Polymorphic owner. No FK: the target is a user or a group row. */
const owner = () => ({
  ownerType: text('owner_type').$type<OwnerType>().notNull(),
  ownerId: text('owner_id').notNull(),
});

export const defaultSettings = pgTable(
  'default_settings',
  {
    id: integer('id').primaryKey().default(1),
    language: text('language').notNull().default('en'),
    timezone: text('timezone').notNull().default('UTC'),
    firstWeekday: integer('first_weekday').notNull().default(1),
    earningColor: text('earning_color').notNull().default('#16a34a'),
    expenseColor: text('expense_color').notNull().default('#dc2626'),
    defaultView: text('default_view').notNull().default('calendar'),
    notifySharedTransaction: boolean('notify_shared_transaction').notNull().default(true),
    notifyGroupInvite: boolean('notify_group_invite').notNull().default(true),
    notifyBudgetExceeded: boolean('notify_budget_exceeded').notNull().default(true),
    notifyRecurringReminder: boolean('notify_recurring_reminder').notNull().default(true),
    notifyImportSummary: boolean('notify_import_summary').notNull().default(true),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('default_settings_singleton', sql`${t.id} = 1`),
    check('default_settings_weekday', sql`${t.firstWeekday} between 0 and 6`),
  ],
);

export const userSettings = pgTable(
  'user_settings',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'cascade' }),
    language: text('language').notNull(),
    timezone: text('timezone').notNull(),
    firstWeekday: integer('first_weekday').notNull(),
    earningColor: text('earning_color').notNull(),
    expenseColor: text('expense_color').notNull(),
    defaultView: text('default_view').notNull(),
    notifySharedTransaction: boolean('notify_shared_transaction').notNull().default(true),
    notifyGroupInvite: boolean('notify_group_invite').notNull().default(true),
    notifyBudgetExceeded: boolean('notify_budget_exceeded').notNull().default(true),
    notifyRecurringReminder: boolean('notify_recurring_reminder').notNull().default(true),
    notifyImportSummary: boolean('notify_import_summary').notNull().default(true),
    updatedAt: updatedAt(),
  },
  (t) => [check('user_settings_weekday', sql`${t.firstWeekday} between 0 and 6`)],
);

export const groups = pgTable('groups', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  createdBy: text('created_by')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const GROUP_ROLES = ['admin', 'editor', 'viewer'] as const;
export type GroupRole = (typeof GROUP_ROLES)[number];

export const invites = pgTable(
  'invites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tokenHash: text('token_hash').notNull().unique(),
    email: text('email'),
    /** Set for group invites: the invitee joins this group with `role`. */
    groupId: uuid('group_id').references(() => groups.id, { onDelete: 'cascade' }),
    role: text('role').$type<Exclude<GroupRole, 'admin'>>(),
    createdBy: text('created_by')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    expiresAt: tstz('expires_at').notNull(),
    usedAt: tstz('used_at'),
    usedBy: text('used_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    check('invites_role', sql`${t.role} is null or ${t.role} in ('editor','viewer')`),
    check('invites_group_role', sql`(${t.groupId} is null) = (${t.role} is null)`),
  ],
);

export const memberships = pgTable(
  'memberships',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: text('role').$type<GroupRole>().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.userId] }),
    check('memberships_role', sql`${t.role} in ('admin','editor','viewer')`),
  ],
);

/** One-time password-reset links the administrator creates for a user. */
export const passwordResets = pgTable('password_resets', {
  id: uuid('id').primaryKey().defaultRandom(),
  tokenHash: text('token_hash').notNull().unique(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  createdBy: text('created_by')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  expiresAt: tstz('expires_at').notNull(),
  usedAt: tstz('used_at'),
  createdAt: createdAt(),
});

export const currencies = pgTable(
  'currencies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...owner(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    precision: integer('precision').notNull(),
    isCustom: boolean('is_custom').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('currencies_owner_code').on(t.ownerType, t.ownerId, t.code),
    check('currencies_precision', sql`${t.precision} between 0 and 18`),
    check('currencies_owner_type', sql`${t.ownerType} in ('user','group')`),
  ],
);

export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...owner(),
    name: text('name').notNull(),
    type: text('type').notNull(),
    description: text('description'),
    defaultCurrency: text('default_currency').notNull(),
    hidden: boolean('hidden').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('accounts_owner_idx').on(t.ownerType, t.ownerId),
    check('accounts_owner_type', sql`${t.ownerType} in ('user','group')`),
  ],
);

export const CATEGORY_KINDS = ['expense', 'earning'] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];

export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...owner(),
    kind: text('kind').$type<CategoryKind>().notNull(),
    name: text('name').notNull(),
    parentId: uuid('parent_id').references((): AnyPgColumn => categories.id, {
      onDelete: 'restrict',
    }),
    /** Manual position among siblings (same owner, kind and parent). */
    sortOrder: integer('sort_order').notNull().default(0),
    /** Set for categories the owner cannot edit or delete (e.g. `fees`). */
    systemKey: text('system_key'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('categories_owner_idx').on(t.ownerType, t.ownerId),
    uniqueIndex('categories_system_key_idx')
      .on(t.ownerType, t.ownerId, t.systemKey)
      .where(sql`${t.systemKey} is not null`),
    check('categories_kind', sql`${t.kind} in ('expense','earning')`),
    check('categories_owner_type', sql`${t.ownerType} in ('user','group')`),
  ],
);

export const tags = pgTable(
  'tags',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...owner(),
    name: text('name').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('tags_owner_name').on(t.ownerType, t.ownerId, t.name)],
);

export const FREQUENCIES = ['daily', 'weekly', 'monthly', 'yearly'] as const;

/** Transaction values copied into every occurrence. Amounts are minor-unit strings. */
export interface RepetitionTemplate {
  type: 'expense' | 'earning' | 'transfer' | 'conversion';
  currency: string;
  amount: string;
  name: string | null;
  notes: string | null;
  tags: string[];
  fee: string | null;
  destinationCurrency: string | null;
  destinationAmount: string | null;
  categoryId: string | null;
}

export const repetitions = pgTable(
  'repetitions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...owner(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    destinationAccountId: uuid('destination_account_id').references(() => accounts.id, {
      onDelete: 'cascade',
    }),
    frequency: text('frequency').$type<(typeof FREQUENCIES)[number]>().notNull(),
    interval: integer('interval').notNull().default(1),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    endDate: date('end_date', { mode: 'string' }),
    /** Zone and local time of day used to place occurrences. */
    timeZone: text('time_zone').notNull().default('UTC'),
    localTime: text('local_time').notNull().default('00:00:00'),
    /** Occurrences up to this day exist; null = none generated yet. */
    materializedThrough: date('materialized_through', { mode: 'string' }),
    template: jsonb('template').$type<RepetitionTemplate>().notNull(),
    /** Null for rows that predate creator tracking, or after the user is deleted. */
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('repetitions_owner_idx').on(t.ownerType, t.ownerId),
    index('repetitions_account_idx').on(t.accountId),
    check('repetitions_owner_type', sql`${t.ownerType} in ('user','group')`),
    check('repetitions_frequency', sql`${t.frequency} in ('daily','weekly','monthly','yearly')`),
    check('repetitions_interval', sql`${t.interval} >= 1`),
    check('repetitions_end_date', sql`${t.endDate} is null or ${t.endDate} >= ${t.startDate}`),
  ],
);

export const TRANSACTION_TYPE_VALUES = [
  'expense',
  'earning',
  'transfer',
  'conversion',
  'adjustment',
] as const;

export const transactions = pgTable(
  'transactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    type: text('type').$type<(typeof TRANSACTION_TYPE_VALUES)[number]>().notNull(),
    occurredAt: tstz('occurred_at').notNull(),
    currency: text('currency').notNull(),
    amount: money('amount').notNull(),
    name: text('name'),
    notes: text('notes'),
    /** Source (expense, transfer), destination (earning), or the account itself (conversion, adjustment). */
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    destinationAccountId: uuid('destination_account_id').references(() => accounts.id, {
      onDelete: 'cascade',
    }),
    fee: money('fee'),
    destinationCurrency: text('destination_currency'),
    destinationAmount: money('destination_amount'),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'restrict' }),
    repetitionId: uuid('repetition_id').references(() => repetitions.id, { onDelete: 'set null' }),
    occurrenceDate: date('occurrence_date', { mode: 'string' }),
    /** Edited on its own: bulk series edits and deletes leave it alone. */
    detached: boolean('detached').notNull().default(false),
    /** Tombstone of a skipped occurrence; hidden from every read. */
    skipped: boolean('skipped').notNull().default(false),
    /** Null for rows that predate creator tracking, or after the user is deleted. */
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('transactions_balance_idx').on(t.accountId, t.currency, t.occurredAt),
    index('transactions_destination_idx').on(t.destinationAccountId),
    index('transactions_occurred_idx').on(t.occurredAt),
    unique('transactions_occurrence').on(t.repetitionId, t.occurrenceDate),
    check(
      'transactions_type',
      sql`${t.type} in ('expense','earning','transfer','conversion','adjustment')`,
    ),
    check(
      'transactions_expense_earning_shape',
      sql`${t.type} not in ('expense','earning') or (
        ${t.amount} >= 0 and ${t.destinationAccountId} is null and ${t.fee} is null
        and ${t.destinationCurrency} is null and ${t.destinationAmount} is null)`,
    ),
    check(
      'transactions_transfer_shape',
      sql`${t.type} <> 'transfer' or (
        ${t.amount} > 0 and ${t.destinationAccountId} is not null
        and ${t.destinationAccountId} <> ${t.accountId}
        and ${t.fee} is not null and ${t.fee} >= 0
        and ${t.destinationCurrency} is null and ${t.destinationAmount} is null
        and ${t.categoryId} is null)`,
    ),
    check(
      'transactions_conversion_shape',
      sql`${t.type} <> 'conversion' or (
        ${t.amount} > 0 and ${t.destinationCurrency} is not null
        and ${t.destinationCurrency} <> ${t.currency}
        and ${t.destinationAmount} is not null and ${t.destinationAmount} > 0
        and ${t.destinationAccountId} is null and ${t.fee} is null
        and ${t.categoryId} is null)`,
    ),
    check(
      'transactions_adjustment_shape',
      sql`${t.type} <> 'adjustment' or (
        ${t.amount} <> 0 and ${t.categoryId} is null and ${t.destinationAccountId} is null
        and ${t.fee} is null and ${t.destinationCurrency} is null and ${t.destinationAmount} is null)`,
    ),
  ],
);

export const transactionTags = pgTable(
  'transaction_tags',
  {
    transactionId: uuid('transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'cascade' }),
    tagId: uuid('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.transactionId, t.tagId] }),
    index('transaction_tags_tag_idx').on(t.tagId),
  ],
);

export const budgets = pgTable(
  'budgets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...owner(),
    periodicity: text('periodicity').$type<'monthly' | 'yearly'>().notNull(),
    /** null = all non-hidden accounts */
    accountIds: uuid('account_ids').array(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('budgets_one_per_owner').on(t.ownerType, t.ownerId),
    check('budgets_periodicity', sql`${t.periodicity} in ('monthly','yearly')`),
  ],
);

export const budgetItems = pgTable(
  'budget_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    budgetId: uuid('budget_id')
      .notNull()
      .references(() => budgets.id, { onDelete: 'cascade' }),
    /** null = global (all categories) */
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'cascade' }),
    currency: text('currency').notNull(),
    amount: money('amount').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('budget_items_unique').on(t.budgetId, t.categoryId, t.currency).nullsNotDistinct(),
    check('budget_items_amount', sql`${t.amount} > 0`),
  ],
);

export const shares = pgTable(
  'shares',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    sharedWithUserId: text('shared_with_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** null = all accounts of the owner */
    accountIds: uuid('account_ids').array(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('shares_pair').on(t.ownerUserId, t.sharedWithUserId)],
);

export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  payload: jsonb('payload').notNull(),
  readAt: tstz('read_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
