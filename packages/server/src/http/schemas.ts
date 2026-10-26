import { z } from '@hono/zod-openapi';
import { LANGUAGES } from '../config';
import { VIEWS } from '../services/settings';

export { z };

export const Uuid = z.uuid();
export const Instant = z.iso
  .datetime({ offset: true })
  .openapi({ example: '2026-10-25T14:30:00+02:00' });
export const LocalDateText = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .openapi({ example: '2026-10-25', description: 'Calendar day, YYYY-MM-DD' });
export const MonthText = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  .openapi({ example: '2026-10' });
export const CurrencyCode = z
  .string()
  .regex(/^[A-Z][A-Z0-9_]{1,9}$/)
  .openapi({ example: 'EUR' });
export const MinorUnits = z
  .string()
  .regex(/^-?\d+$/)
  .openapi({ description: 'Signed integer in minor units of the currency', example: '1250' });
export const PositiveMinorUnits = z
  .string()
  .regex(/^\d+$/)
  .openapi({ description: 'Non-negative integer in minor units of the currency', example: '1250' });
export const DecimalText = z
  .string()
  .regex(/^\d+(\.\d+)?$/)
  .openapi({ example: '1.0850' });

export const ErrorSchema = z
  .object({ code: z.string(), message: z.string(), details: z.unknown().optional() })
  .openapi('Error');

export const AmountSchema = z
  .object({ currency: CurrencyCode, amount: MinorUnits })
  .openapi('Amount');

export const Language = z.enum(LANGUAGES);
export const Page = {
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.string().max(200).optional(),
};

export const CurrencySchema = z
  .object({
    code: z.string(),
    name: z.string(),
    precision: z.number().int(),
    isCustom: z.boolean(),
    updatedAt: Instant,
  })
  .openapi('Currency');

export const CategorySchema = z
  .object({
    id: Uuid,
    kind: z.enum(['expense', 'earning']),
    name: z.string(),
    parentId: Uuid.nullable(),
    system: z
      .boolean()
      .openapi({ description: 'System categories (Fees) cannot be edited or deleted' }),
    updatedAt: Instant,
  })
  .openapi('Category');

export const AccountSchema = z
  .object({
    id: Uuid,
    ownerType: z.enum(['user', 'group']),
    ownerId: z.string(),
    name: z.string(),
    type: z.string(),
    description: z.string().nullable(),
    defaultCurrency: CurrencyCode,
    hidden: z.boolean(),
    createdAt: Instant,
    updatedAt: Instant,
  })
  .openapi('Account');

export const FrequencySchema = z.enum(['daily', 'weekly', 'monthly', 'yearly']);

export const RepeatInputSchema = z
  .object({
    frequency: FrequencySchema,
    interval: z
      .number()
      .int()
      .min(1)
      .max(1000)
      .optional()
      .openapi({ description: 'Every N units; default 1' }),
    endDate: LocalDateText.nullish().openapi({
      description: 'Last day of the series, inclusive; none = forever',
    }),
  })
  .openapi('RepeatInput');

export const RepeatSchema = z
  .object({
    frequency: FrequencySchema,
    interval: z.number().int(),
    endDate: LocalDateText.nullable(),
  })
  .openapi('Repeat');

export const ScopeSchema = z.enum(['this', 'future', 'all']).openapi({
  description:
    'Which occurrences of a repeating transaction to change: only this one (detaches it; delete skips it), this and later ones, or the whole series. Detached occurrences are never overwritten.',
});

const txBase = z.object({
  accountId: Uuid,
  occurredAt: Instant,
  currency: CurrencyCode,
  name: z.string().max(200).nullish(),
  notes: z.string().max(2000).nullish(),
  tags: z.array(z.string().min(1).max(50)).max(20).optional(),
  repeat: RepeatInputSchema.optional().openapi({
    description:
      'Makes the transaction the first occurrence of a series (not for adjustments). With scope future or all on an existing occurrence it replaces the rule.',
  }),
  updatedAt: Instant.optional().openapi({
    description: 'updatedAt last read; required to change an existing transaction',
  }),
});

export const TransactionInputSchema = z
  .discriminatedUnion('type', [
    txBase.extend({
      type: z.literal('expense'),
      amount: PositiveMinorUnits,
      categoryId: Uuid.nullish(),
    }),
    txBase.extend({
      type: z.literal('earning'),
      amount: PositiveMinorUnits,
      categoryId: Uuid.nullish(),
    }),
    txBase.extend({
      type: z.literal('transfer'),
      amount: PositiveMinorUnits,
      destinationAccountId: Uuid,
      fee: PositiveMinorUnits.optional(),
    }),
    txBase.extend({
      type: z.literal('conversion'),
      amount: PositiveMinorUnits,
      destinationCurrency: CurrencyCode,
      destinationAmount: PositiveMinorUnits.optional(),
      rate: DecimalText.optional().openapi({
        description: 'Destination units per source unit; used when destinationAmount is omitted',
      }),
    }),
    txBase.extend({
      type: z.literal('adjustment'),
      amount: MinorUnits.optional().openapi({ description: 'Signed difference to record' }),
      targetBalance: MinorUnits.optional().openapi({
        description: 'Balance the account should have at occurredAt; amount is derived',
      }),
    }),
  ])
  .openapi('TransactionInput');

export const TransactionSchema = z
  .object({
    id: Uuid,
    type: z.enum(['expense', 'earning', 'transfer', 'conversion', 'adjustment']),
    occurredAt: Instant,
    currency: CurrencyCode,
    amount: MinorUnits,
    name: z.string().nullable(),
    notes: z.string().nullable(),
    tags: z.array(z.string()),
    accountId: Uuid,
    destinationAccountId: Uuid.nullable(),
    fee: MinorUnits.nullable(),
    destinationCurrency: CurrencyCode.nullable(),
    destinationAmount: MinorUnits.nullable(),
    rate: z
      .string()
      .nullable()
      .openapi({ description: 'Conversions only, derived from the amounts' }),
    categoryId: Uuid.nullable(),
    repetitionId: Uuid.nullable(),
    occurrenceDate: LocalDateText.nullable(),
    detached: z
      .boolean()
      .openapi({ description: 'Edited on its own; bulk edits of the series skip it' }),
    repeat: RepeatSchema.nullable(),
    createdAt: Instant,
    updatedAt: Instant,
  })
  .openapi('Transaction');

export const TransactionPageSchema = z
  .object({ items: z.array(TransactionSchema), nextCursor: z.string().nullable() })
  .openapi('TransactionPage');

export const SettingsSchema = z
  .object({
    language: Language,
    timezone: z.string(),
    firstWeekday: z.number().int().min(0).max(6).openapi({ description: '0 = Sunday' }),
    earningColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    expenseColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    defaultView: z.enum(VIEWS),
    updatedAt: Instant,
  })
  .openapi('Settings');

export const SettingsPatchSchema = SettingsSchema.omit({ updatedAt: true })
  .partial()
  .openapi('SettingsPatch');

export const UserSchema = z
  .object({
    id: z.string(),
    username: z.string().nullable(),
    name: z.string(),
    email: z.string(),
    isAdmin: z.boolean(),
    createdAt: Instant,
  })
  .openapi('User');

export const ApiKeySchema = z
  .object({
    id: z.string(),
    name: z.string().nullable(),
    start: z.string().nullable(),
    createdAt: Instant,
    expiresAt: Instant.nullable(),
  })
  .openapi('ApiKey');
