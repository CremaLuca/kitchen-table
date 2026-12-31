import { isValidTimeZone } from '@kitchen-table/domain';
import { eq } from 'drizzle-orm';
import type { AppConfig, LANGUAGES } from '../config';
import type { Db } from '../db';
import { defaultSettings, userSettings } from '../db/schema';
import { ValidationError } from '../errors';

export const VIEWS = ['calendar', 'budget', 'statistics', 'accounts'] as const;

export interface SettingsValues {
  language: (typeof LANGUAGES)[number];
  timezone: string;
  firstWeekday: number;
  earningColor: string;
  expenseColor: string;
  defaultView: (typeof VIEWS)[number];
  notifySharedTransaction: boolean;
  notifyGroupInvite: boolean;
  notifyBudgetExceeded: boolean;
  notifyRecurringReminder: boolean;
  notifyImportSummary: boolean;
}

export interface SettingsDto extends SettingsValues {
  updatedAt: Date;
}

function toDto(
  row: typeof defaultSettings.$inferSelect | typeof userSettings.$inferSelect,
): SettingsDto {
  return {
    language: row.language as SettingsDto['language'],
    timezone: row.timezone,
    firstWeekday: row.firstWeekday,
    earningColor: row.earningColor,
    expenseColor: row.expenseColor,
    defaultView: row.defaultView as SettingsDto['defaultView'],
    notifySharedTransaction: row.notifySharedTransaction,
    notifyGroupInvite: row.notifyGroupInvite,
    notifyBudgetExceeded: row.notifyBudgetExceeded,
    notifyRecurringReminder: row.notifyRecurringReminder,
    notifyImportSummary: row.notifyImportSummary,
    updatedAt: row.updatedAt,
  };
}

function validate(values: Partial<SettingsValues>): void {
  if (values.timezone !== undefined && !isValidTimeZone(values.timezone)) {
    throw new ValidationError('invalid_timezone', `Unknown timezone: ${values.timezone}`);
  }
}

/** Creates the singleton row on first use; language and timezone come from the deployment env. */
export async function ensureDefaultSettings(
  db: Db,
  config: Pick<AppConfig, 'defaultLanguage' | 'defaultTimezone'>,
) {
  await db
    .insert(defaultSettings)
    .values({ id: 1, language: config.defaultLanguage, timezone: config.defaultTimezone })
    .onConflictDoNothing();
}

export async function getDefaultSettings(db: Db): Promise<SettingsDto> {
  const [row] = await db.select().from(defaultSettings).where(eq(defaultSettings.id, 1));
  if (!row) throw new Error('default settings missing; startup bootstrap did not run');
  return toDto(row);
}

export async function updateDefaultSettings(
  db: Db,
  patch: Partial<SettingsValues>,
  now: Date,
): Promise<SettingsDto> {
  validate(patch);
  await db
    .update(defaultSettings)
    .set({ ...patch, updatedAt: now })
    .where(eq(defaultSettings.id, 1));
  return getDefaultSettings(db);
}

/** Copies the defaults so later changes to them do not affect existing users. */
export async function createUserSettings(db: Db, userId: string): Promise<void> {
  const d = await getDefaultSettings(db);
  await db
    .insert(userSettings)
    .values({
      userId,
      language: d.language,
      timezone: d.timezone,
      firstWeekday: d.firstWeekday,
      earningColor: d.earningColor,
      expenseColor: d.expenseColor,
      defaultView: d.defaultView,
      notifySharedTransaction: d.notifySharedTransaction,
      notifyGroupInvite: d.notifyGroupInvite,
      notifyBudgetExceeded: d.notifyBudgetExceeded,
      notifyRecurringReminder: d.notifyRecurringReminder,
      notifyImportSummary: d.notifyImportSummary,
    })
    .onConflictDoNothing();
}

export async function getUserSettings(db: Db, userId: string): Promise<SettingsDto> {
  const [row] = await db.select().from(userSettings).where(eq(userSettings.userId, userId));
  if (row) return toDto(row);
  await createUserSettings(db, userId);
  const [created] = await db.select().from(userSettings).where(eq(userSettings.userId, userId));
  return toDto(created!);
}

export async function updateUserSettings(
  db: Db,
  userId: string,
  patch: Partial<SettingsValues>,
  now: Date,
): Promise<SettingsDto> {
  validate(patch);
  await getUserSettings(db, userId);
  await db
    .update(userSettings)
    .set({ ...patch, updatedAt: now })
    .where(eq(userSettings.userId, userId));
  return getUserSettings(db, userId);
}
