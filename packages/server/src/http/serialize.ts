import type { z } from '@hono/zod-openapi';
import { capabilitiesOf, type Actor } from '../authz';
import type { AccountRow } from '../services/accounts';
import type { ApiKeyDto } from '../services/apikeys';
import type { CategoryRow } from '../services/categories';
import type { CurrencyRow } from '../services/currencies';
import type { SettingsDto } from '../services/settings';
import type { TransactionDto } from '../services/transactions';
import type { UserDto } from '../services/users';
import type {
  AccountSchema,
  ApiKeySchema,
  CategorySchema,
  CurrencySchema,
  SettingsSchema,
  TransactionSchema,
  UserSchema,
} from './schemas';

const iso = (d: Date) => d.toISOString();
const str = (v: bigint | null) => (v === null ? null : v.toString());

export const serializeCurrency = (
  r: CurrencyRow,
  actor: Actor,
): z.infer<typeof CurrencySchema> => ({
  ownerType: r.ownerType,
  ownerId: r.ownerId,
  code: r.code,
  name: r.name,
  precision: r.precision,
  isCustom: r.isCustom,
  capabilities: capabilitiesOf(actor, r),
  updatedAt: iso(r.updatedAt),
});

export const serializeCategory = (
  r: CategoryRow,
  actor: Actor,
): z.infer<typeof CategorySchema> => ({
  id: r.id,
  ownerType: r.ownerType,
  ownerId: r.ownerId,
  kind: r.kind,
  name: r.name,
  parentId: r.parentId,
  sortOrder: r.sortOrder,
  system: r.systemKey !== null,
  capabilities: capabilitiesOf(actor, r),
  updatedAt: iso(r.updatedAt),
});

export const serializeAccount = (r: AccountRow, actor: Actor): z.infer<typeof AccountSchema> => ({
  id: r.id,
  ownerType: r.ownerType,
  ownerId: r.ownerId,
  name: r.name,
  type: r.type,
  description: r.description,
  defaultCurrency: r.defaultCurrency,
  hidden: r.hidden,
  capabilities: capabilitiesOf(actor, { ...r, accountId: r.id }),
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
});

export const serializeTransaction = ({
  row: r,
  tags,
  rate,
  repeat,
  creator,
}: TransactionDto): z.infer<typeof TransactionSchema> => ({
  id: r.id,
  type: r.type,
  occurredAt: iso(r.occurredAt),
  currency: r.currency,
  amount: r.amount.toString(),
  name: r.name,
  notes: r.notes,
  tags,
  accountId: r.accountId,
  destinationAccountId: r.destinationAccountId,
  fee: str(r.fee),
  destinationCurrency: r.destinationCurrency,
  destinationAmount: str(r.destinationAmount),
  rate,
  categoryId: r.categoryId,
  repetitionId: r.repetitionId,
  occurrenceDate: r.occurrenceDate,
  detached: r.detached,
  repeat,
  createdBy: creator,
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
});

export const serializeSettings = (s: SettingsDto): z.infer<typeof SettingsSchema> => ({
  ...s,
  updatedAt: iso(s.updatedAt),
});

export const serializeUser = (u: UserDto): z.infer<typeof UserSchema> => ({
  ...u,
  createdAt: iso(u.createdAt),
});

export const serializeApiKey = (k: ApiKeyDto): z.infer<typeof ApiKeySchema> => ({
  ...k,
  createdAt: iso(k.createdAt),
  expiresAt: k.expiresAt ? iso(k.expiresAt) : null,
});

export const amounts = (list: { currency: string; amount: bigint; precision?: number }[]) =>
  list.map((a) => ({
    currency: a.currency,
    amount: a.amount.toString(),
    ...(a.precision === undefined ? {} : { precision: a.precision }),
  }));
