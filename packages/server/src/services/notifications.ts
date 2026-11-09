import {
  addDays,
  formatAmount,
  localDateOf,
  occurrencesBetween,
  type LocalDate,
} from '@kitchen-table/domain';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Actor } from '../authz';
import type { Language } from '../config';
import type { AppDeps } from '../context';
import type { Db } from '../db';
import { user } from '../db/auth-schema';
import {
  accounts,
  categories,
  groups,
  memberships,
  notifications,
  pushSubscriptions,
  repetitions,
  shares,
  transactions,
  userSettings,
} from '../db/schema';
import { NotFoundError, ValidationError } from '../errors';
import { SubscriptionGoneError } from '../push';
import { getBudgetStatus } from './budgets';
import { precisionsFor } from './currencies';
import { ruleOf } from './recurrence';
import { getUserSettings } from './settings';
import type { TransactionDto } from './transactions';

export const NOTIFICATION_TYPES = [
  'shared_transaction',
  'group_invite',
  'budget_exceeded',
  'recurring_reminder',
  'import_summary',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

type Deps = Pick<AppDeps, 'db' | 'config' | 'logger' | 'push' | 'now'>;
type Payload = Record<string, string>;

export interface Rendered {
  title: string;
  body: string;
  /** Where the click on the notification leads, relative to the app. */
  url: string;
}

const KIND = {
  en: {
    expense: 'Expense',
    earning: 'Earning',
    transfer: 'Transfer',
    conversion: 'Conversion',
    adjustment: 'Balance adjustment',
  },
  it: {
    expense: 'Spesa',
    earning: 'Entrata',
    transfer: 'Trasferimento',
    conversion: 'Conversione',
    adjustment: 'Rettifica del saldo',
  },
} satisfies Record<Language, Record<string, string>>;

const TEXT = {
  en: {
    shared: (p: Payload) => ({
      title: `${p.author} added a transaction`,
      body: `${p.kind} ${p.amount} on ${p.account}${p.name ? `: ${p.name}` : ''}`,
    }),
    invite: (p: Payload) => ({
      title: `Invitation to the group "${p.group}"`,
      body: `${p.inviter} invited you. Open the link to join.`,
    }),
    budget: (p: Payload) => ({
      title: `Budget exceeded in "${p.group}"`,
      body: `${p.category || 'Total'}: ${p.spent} spent of ${p.budget}`,
    }),
    reminder: (p: Payload) => ({
      title: 'Repeating transaction tomorrow',
      body: `${p.kind} ${p.amount} on ${p.account}${p.name ? `: ${p.name}` : ''} (${p.date})`,
    }),
    imported: (p: Payload) => ({
      title: `${p.author} imported transactions`,
      body: `${p.count} added to ${p.owner}`,
    }),
  },
  it: {
    shared: (p: Payload) => ({
      title: `${p.author} ha aggiunto una transazione`,
      body: `${p.kind} ${p.amount} su ${p.account}${p.name ? `: ${p.name}` : ''}`,
    }),
    invite: (p: Payload) => ({
      title: `Invito al gruppo "${p.group}"`,
      body: `${p.inviter} ti ha invitato. Apri il link per partecipare.`,
    }),
    budget: (p: Payload) => ({
      title: `Budget superato in "${p.group}"`,
      body: `${p.category || 'Totale'}: speso ${p.spent} su ${p.budget}`,
    }),
    reminder: (p: Payload) => ({
      title: 'Transazione ricorrente domani',
      body: `${p.kind} ${p.amount} su ${p.account}${p.name ? `: ${p.name}` : ''} (${p.date})`,
    }),
    imported: (p: Payload) => ({
      title: `${p.author} ha importato delle transazioni`,
      body: `${p.count} aggiunte a ${p.owner}`,
    }),
  },
} satisfies Record<Language, Record<string, (p: Payload) => { title: string; body: string }>>;

/** Text of a notification in the language of the reader. */
export function render(type: NotificationType, payload: Payload, language: string): Rendered {
  const lang: Language = language === 'it' ? 'it' : 'en';
  const text = TEXT[lang];
  switch (type) {
    case 'shared_transaction':
      return {
        ...text.shared({
          ...payload,
          kind: KIND[lang][payload.kind as keyof (typeof KIND)['en']] ?? '',
        }),
        url: '/calendar',
      };
    case 'group_invite':
      return { ...text.invite(payload), url: payload.url ?? '/groups' };
    case 'budget_exceeded':
      return { ...text.budget(payload), url: '/budget' };
    case 'import_summary':
      return { ...text.imported(payload), url: '/calendar' };
    case 'recurring_reminder':
      return {
        ...text.reminder({
          ...payload,
          kind: KIND[lang][payload.kind as keyof (typeof KIND)['en']] ?? '',
        }),
        url: '/calendar',
      };
  }
}

async function languagesOf(db: Db, userIds: string[]): Promise<Map<string, string>> {
  const rows = await db
    .select({ userId: userSettings.userId, language: userSettings.language })
    .from(userSettings)
    .where(inArray(userSettings.userId, userIds));
  return new Map(rows.map((r) => [r.userId, r.language]));
}

const PUSH_PREFERENCE = {
  shared_transaction: userSettings.notifySharedTransaction,
  group_invite: userSettings.notifyGroupInvite,
  budget_exceeded: userSettings.notifyBudgetExceeded,
  recurring_reminder: userSettings.notifyRecurringReminder,
  import_summary: userSettings.notifyImportSummary,
} satisfies Record<NotificationType, unknown>;

/** Users without a settings row have not opted out, so they are not listed. */
async function optedOutOfPush(db: Db, userIds: string[], type: NotificationType) {
  const rows = await db
    .select({ userId: userSettings.userId })
    .from(userSettings)
    .where(and(inArray(userSettings.userId, userIds), eq(PUSH_PREFERENCE[type], false)));
  return new Set(rows.map((r) => r.userId));
}

/** Stores the notification for each user and pushes it to their devices without waiting for the push services. */
export async function notifyUsers(
  deps: Deps,
  userIds: string[],
  type: NotificationType,
  payload: Payload,
): Promise<void> {
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return;
  await deps.db.insert(notifications).values(unique.map((userId) => ({ userId, type, payload })));
  if (!deps.push) return;
  const optedOut = await optedOutOfPush(deps.db, unique, type);
  const pushable = unique.filter((id) => !optedOut.has(id));
  if (pushable.length === 0) return;
  const subs = await deps.db
    .select()
    .from(pushSubscriptions)
    .where(inArray(pushSubscriptions.userId, pushable));
  if (subs.length === 0) return;
  const languages = await languagesOf(deps.db, unique);
  for (const sub of subs) {
    const message = JSON.stringify(
      render(type, payload, languages.get(sub.userId) ?? deps.config.defaultLanguage),
    );
    deps.push.send(sub, message).catch((err: unknown) => {
      if (err instanceof SubscriptionGoneError) {
        // Query builders only run when awaited.
        void (async () => {
          await deps.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
        })().catch((e: unknown) => deps.logger.warn({ err: e }, 'could not drop subscription'));
      } else {
        deps.logger.warn({ err }, 'push failed');
      }
    });
  }
}

/** Notifications must never fail the write that triggered them. */
async function safely(deps: Deps, what: string, task: () => Promise<void>): Promise<void> {
  try {
    await task();
  } catch (err) {
    deps.logger.warn({ err }, `could not create ${what} notifications`);
  }
}

type AccountRow = typeof accounts.$inferSelect;

/** People who see the account: group members, or the owner plus users it is shared with. */
async function viewersOf(db: Db, account: AccountRow, includeShares: boolean): Promise<string[]> {
  if (account.ownerType === 'group') {
    const rows = await db
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(eq(memberships.groupId, account.ownerId));
    return rows.map((r) => r.userId);
  }
  const ids = [account.ownerId];
  if (includeShares) {
    const rows = await db
      .select({ userId: shares.sharedWithUserId })
      .from(shares)
      .where(
        and(
          eq(shares.ownerUserId, account.ownerId),
          or(isNull(shares.accountIds), sql`${account.id}::uuid = any(${shares.accountIds})`),
        ),
      );
    ids.push(...rows.map((r) => r.userId));
  }
  return ids;
}

const amountText = (minor: bigint, currency: string, precisions: Map<string, number>) =>
  `${formatAmount(minor, precisions.get(currency) ?? 2)} ${currency}`;

/** After a new transaction: tell the other people who see the account, and watch group budgets. */
export async function notifyTransactionCreated(
  deps: Deps,
  actor: Actor,
  dto: TransactionDto,
): Promise<void> {
  await safely(deps, 'transaction', async () => {
    const { row } = dto;
    const [account] = await deps.db.select().from(accounts).where(eq(accounts.id, row.accountId));
    if (!account) return;
    const [author] = await deps.db
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, actor.userId));
    const precisions = await precisionsFor(deps.db, account);
    const viewers = await viewersOf(deps.db, account, true);
    if (row.destinationAccountId) {
      const [destination] = await deps.db
        .select()
        .from(accounts)
        .where(eq(accounts.id, row.destinationAccountId));
      if (destination) viewers.push(...(await viewersOf(deps.db, destination, true)));
    }
    const others = viewers.filter((id) => id !== actor.userId);
    await notifyUsers(deps, others, 'shared_transaction', {
      author: author?.name ?? '',
      account: account.name,
      kind: row.type,
      amount: amountText(row.amount, row.currency, precisions),
      name: row.name ?? '',
    });
    if (account.ownerType === 'group' && row.type === 'expense') {
      await notifyBudgetExceeded(deps, actor, account, [{ row, previous: null }], precisions);
    }
  });
}

/** After an edit: group members hear about a budget line the change pushed over its limit. */
export async function notifyTransactionChanged(
  deps: Deps,
  actor: Actor,
  dto: TransactionDto,
  previous: TransactionDto['row'] | null,
): Promise<void> {
  await safely(deps, 'budget', async () => {
    const { row } = dto;
    if (row.type !== 'expense') return;
    const [account] = await deps.db.select().from(accounts).where(eq(accounts.id, row.accountId));
    if (account?.ownerType !== 'group') return;
    const precisions = await precisionsFor(deps.db, account);
    await notifyBudgetExceeded(deps, actor, account, [{ row, previous }], precisions);
  });
}

/** After an import: one summary per owner others can see, and one budget check per group. */
export async function notifyImported(
  deps: Deps,
  actor: Actor,
  imported: { rows: TransactionDto['row'][] },
): Promise<void> {
  await safely(deps, 'import', async () => {
    if (imported.rows.length === 0) return;
    const accountIds = [...new Set(imported.rows.map((r) => r.accountId))];
    const accs = await deps.db.select().from(accounts).where(inArray(accounts.id, accountIds));
    const byOwner = new Map<string, AccountRow[]>();
    for (const a of accs) {
      const key = `${a.ownerType}:${a.ownerId}`;
      byOwner.set(key, [...(byOwner.get(key) ?? []), a]);
    }
    const [author] = await deps.db
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, actor.userId));
    for (const owned of byOwner.values()) {
      const first = owned[0]!;
      const ids = new Set(owned.map((a) => a.id));
      const rows = imported.rows.filter((r) => ids.has(r.accountId));
      const viewers = (await Promise.all(owned.map((a) => viewersOf(deps.db, a, true)))).flat();
      const [ownerRow] =
        first.ownerType === 'group'
          ? await deps.db
              .select({ name: groups.name })
              .from(groups)
              .where(eq(groups.id, first.ownerId))
          : await deps.db.select({ name: user.name }).from(user).where(eq(user.id, first.ownerId));
      await notifyUsers(
        deps,
        viewers.filter((id) => id !== actor.userId),
        'import_summary',
        { author: author?.name ?? '', owner: ownerRow?.name ?? '', count: String(rows.length) },
      );
      const expenses = rows.filter((r) => r.type === 'expense');
      if (first.ownerType === 'group' && expenses.length > 0) {
        const precisions = await precisionsFor(deps.db, first);
        await notifyBudgetExceeded(
          deps,
          actor,
          first,
          expenses.map((row) => ({ row, previous: null })),
          precisions,
        );
      }
    }
  });
}

/** Group members (not the author) hear about a budget line these expenses pushed over its limit. */
async function notifyBudgetExceeded(
  deps: Deps,
  actor: Actor,
  account: AccountRow,
  changes: { row: TransactionDto['row']; previous: TransactionDto['row'] | null }[],
  precisions: Map<string, number>,
): Promise<void> {
  const owner = { ownerType: 'group', ownerId: account.ownerId } as const;
  const { timezone } = await getUserSettings(deps.db, actor.userId);
  let status;
  try {
    status = await getBudgetStatus(deps, actor, owner);
  } catch (err) {
    if (err instanceof NotFoundError) return;
    throw err;
  }
  const cats = await deps.db
    .select({ id: categories.id, name: categories.name, parentId: categories.parentId })
    .from(categories)
    .where(and(eq(categories.ownerType, 'group'), eq(categories.ownerId, account.ownerId)));
  // What a version of a transaction adds to a budget line: only expenses inside the running period count.
  const contribution = (tx: TransactionDto['row'] | null, line: (typeof status.rows)[number]) => {
    if (!tx || tx.type !== 'expense') return 0n;
    const day = localDateOf(tx.occurredAt, timezone);
    if (day < status.periodStart || day > status.today) return 0n;
    const parentId = cats.find((c) => c.id === tx.categoryId)?.parentId ?? null;
    const onLine =
      tx.currency === line.currency && [null, tx.categoryId, parentId].includes(line.categoryId);
    return onLine ? tx.amount : 0n;
  };
  const crossed = status.rows.filter((r) => {
    let before = r.spent;
    for (const { row, previous } of changes)
      before += contribution(previous, r) - contribution(row, r);
    return r.spent > r.budget && before <= r.budget;
  });
  if (crossed.length === 0) return;

  const [group] = await deps.db
    .select({ name: groups.name })
    .from(groups)
    .where(eq(groups.id, account.ownerId));
  const members = (await viewersOf(deps.db, account, false)).filter((id) => id !== actor.userId);
  for (const line of crossed) {
    await notifyUsers(deps, members, 'budget_exceeded', {
      group: group?.name ?? '',
      category: cats.find((c) => c.id === line.categoryId)?.name ?? '',
      spent: amountText(line.spent, line.currency, precisions),
      budget: amountText(line.budget, line.currency, precisions),
    });
  }
}

/** An email-bound group invite also shows up for the invitee when they already have an account. */
export async function notifyGroupInvite(
  deps: Deps,
  input: { email: string | null; inviterId: string; groupId: string; url: string },
): Promise<void> {
  if (!input.email) return;
  await safely(deps, 'invite', async () => {
    const [invitee] = await deps.db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, input.email!.toLowerCase()));
    if (!invitee) return;
    const [[inviter], [group]] = await Promise.all([
      deps.db.select({ name: user.name }).from(user).where(eq(user.id, input.inviterId)),
      deps.db.select({ name: groups.name }).from(groups).where(eq(groups.id, input.groupId)),
    ]);
    await notifyUsers(deps, [invitee.id], 'group_invite', {
      inviter: inviter?.name ?? '',
      group: group?.name ?? '',
      url: input.url,
    });
  });
}

/** Tells the people behind each repeating transaction about the occurrence due tomorrow, once. */
export async function runRecurringReminders(deps: Deps): Promise<number> {
  let sent = 0;
  const rows = await deps.db
    .select({ rep: repetitions, account: accounts })
    .from(repetitions)
    .innerJoin(accounts, eq(accounts.id, repetitions.accountId));
  const now = deps.now();
  for (const { rep, account } of rows) {
    const tomorrow: LocalDate = addDays(localDateOf(now, rep.timeZone), 1);
    if (rep.startDate > tomorrow || (rep.endDate !== null && rep.endDate < tomorrow)) continue;
    if (occurrencesBetween(ruleOf(rep), tomorrow, tomorrow).length === 0) continue;
    const key = `${rep.id}:${tomorrow}`;

    const [skipped] = await deps.db
      .select({ id: transactions.id })
      .from(transactions)
      .where(
        and(
          eq(transactions.repetitionId, rep.id),
          eq(transactions.occurrenceDate, tomorrow),
          eq(transactions.skipped, true),
        ),
      );
    if (skipped) continue;
    const [done] = await deps.db
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.type, 'recurring_reminder'),
          sql`${notifications.payload}->>'key' = ${key}`,
        ),
      );
    if (done) continue;

    await safely(deps, 'reminder', async () => {
      const precisions = await precisionsFor(deps.db, account);
      const t = rep.template;
      await notifyUsers(deps, await viewersOf(deps.db, account, false), 'recurring_reminder', {
        key,
        account: account.name,
        kind: t.type,
        amount: amountText(BigInt(t.amount), t.currency, precisions),
        name: t.name ?? '',
        date: tomorrow,
      });
      sent += 1;
    });
  }
  return sent;
}

export interface NotificationDto extends Rendered {
  id: string;
  type: NotificationType;
  readAt: Date | null;
  createdAt: Date;
}

export async function listNotifications(
  deps: Pick<AppDeps, 'db'>,
  userId: string,
  limit = 50,
): Promise<NotificationDto[]> {
  const [settings] = await deps.db
    .select({ language: userSettings.language })
    .from(userSettings)
    .where(eq(userSettings.userId, userId));
  const language = settings?.language ?? 'en';
  const rows = await deps.db
    .select()
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
  return rows.map((r) => ({
    id: r.id,
    type: r.type as NotificationType,
    ...render(r.type as NotificationType, r.payload as Payload, language),
    readAt: r.readAt,
    createdAt: r.createdAt,
  }));
}

export async function markNotificationsRead(
  deps: Pick<AppDeps, 'db' | 'now'>,
  userId: string,
): Promise<void> {
  await deps.db
    .update(notifications)
    .set({ readAt: deps.now(), updatedAt: deps.now() })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
}

export async function saveSubscription(
  deps: Pick<AppDeps, 'db' | 'now'>,
  userId: string,
  sub: { endpoint: string; p256dh: string; auth: string },
): Promise<void> {
  const now = deps.now();
  await deps.db
    .insert(pushSubscriptions)
    .values({ userId, ...sub, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { userId, p256dh: sub.p256dh, auth: sub.auth, updatedAt: now },
    });
}

export async function removeSubscription(
  deps: Pick<AppDeps, 'db'>,
  userId: string,
  endpoint: string,
): Promise<void> {
  await deps.db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
}

const TEST_TEXT = {
  en: { title: 'Test notification', body: 'Notifications work on this device.' },
  it: { title: 'Notifica di prova', body: 'Le notifiche funzionano su questo dispositivo.' },
} satisfies Record<Language, { title: string; body: string }>;

/** Pushes a test message to every device of the user; waits for delivery so failures are reported. */
export async function sendTestNotification(
  deps: Pick<AppDeps, 'db' | 'config' | 'logger' | 'push'>,
  userId: string,
): Promise<{ sent: number }> {
  const push = deps.push;
  if (!push) throw new ValidationError('push_not_configured', 'Push notifications are not configured');
  const subs = await deps.db
    .select()
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId));
  if (subs.length === 0) throw new ValidationError('no_subscription', 'No device is subscribed');
  const language = (await languagesOf(deps.db, [userId])).get(userId);
  const text = TEST_TEXT[language === 'it' ? 'it' : 'en'];
  const message = JSON.stringify({ ...text, url: '/settings' });
  const results = await Promise.allSettled(subs.map((sub) => push.send(sub, message)));
  let sent = 0;
  for (const [i, result] of results.entries()) {
    if (result.status === 'fulfilled') {
      sent++;
    } else if (result.reason instanceof SubscriptionGoneError) {
      await deps.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, subs[i]!.id));
    } else {
      deps.logger.warn({ err: result.reason }, 'test push failed');
    }
  }
  if (sent === 0) throw new ValidationError('push_failed', 'Could not deliver to any device');
  return { sent };
}
