import { and, desc, eq, gt, isNotNull, isNull } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import { assertAdmin, type Actor } from '../authz';
import type { AppDeps } from '../context';
import { account, apikey, session, user } from '../db/auth-schema';
import { groups, invites, passwordResets, userSettings, type GroupRole } from '../db/schema';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import type { Language } from '../config';
import { deleteOwnedData, joinGroup, type AssignableRole } from './groups';

export const USERNAME_RE = /^[a-zA-Z0-9_.]{3,30}$/;
const DEFAULT_INVITE_HOURS = 24;

export interface UserDto {
  id: string;
  username: string | null;
  name: string;
  email: string;
  isAdmin: boolean;
  createdAt: Date;
}

const userColumns = {
  id: user.id,
  username: user.username,
  name: user.name,
  email: user.email,
  isAdmin: user.isAdmin,
  createdAt: user.createdAt,
};

function toUserDto(r: Omit<UserDto, 'isAdmin'> & { isAdmin: boolean | null }): UserDto {
  return { ...r, isAdmin: Boolean(r.isAdmin) };
}

export async function listUsers(deps: Pick<AppDeps, 'db'>): Promise<UserDto[]> {
  const rows = await deps.db.select(userColumns).from(user).orderBy(user.createdAt);
  return rows.map(toUserDto);
}

export async function getUser(deps: Pick<AppDeps, 'db'>, id: string): Promise<UserDto> {
  const [row] = await deps.db.select(userColumns).from(user).where(eq(user.id, id));
  if (!row) throw new NotFoundError();
  return toUserDto(row);
}

export interface NewUser {
  username: string;
  password: string;
  name?: string | undefined;
  email?: string | undefined;
  language?: Language | undefined;
}

/** Creates a user through Better Auth; the user-created hook seeds settings, currencies, categories. */
export async function createUser(
  deps: Pick<AppDeps, 'db' | 'auth'>,
  input: NewUser,
): Promise<UserDto> {
  const username = input.username.toLowerCase();
  const email = (input.email ?? `${username}@users.invalid`).toLowerCase();
  const [clash] = await deps.db
    .select({ id: user.id, username: user.username })
    .from(user)
    .where(eq(user.username, username));
  if (clash) throw new ConflictError('username_taken', 'Username is already taken');
  const [emailClash] = await deps.db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, email));
  if (emailClash) throw new ConflictError('email_taken', 'Email is already in use');

  const created = await deps.auth.api.signUpEmail({
    body: { email, password: input.password, name: input.name?.trim() || input.username, username },
  });
  if (input.language) {
    await deps.db
      .update(userSettings)
      .set({ language: input.language })
      .where(eq(userSettings.userId, created.user.id));
  }
  return getUser(deps, created.user.id);
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export interface InviteDto {
  id: string;
  email: string | null;
  role: AssignableRole | null;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

async function insertInvite(
  deps: Pick<AppDeps, 'db' | 'config' | 'now'>,
  createdBy: string,
  input: {
    email?: string | undefined;
    expiresInHours?: number | undefined;
    group?: { id: string; role: AssignableRole } | undefined;
  },
): Promise<{ invite: InviteDto; token: string; url: string }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(
    deps.now().getTime() + (input.expiresInHours ?? DEFAULT_INVITE_HOURS) * 3_600_000,
  );
  const [row] = await deps.db
    .insert(invites)
    .values({
      tokenHash: hashToken(token),
      email: input.email?.toLowerCase() ?? null,
      groupId: input.group?.id ?? null,
      role: input.group?.role ?? null,
      createdBy,
      expiresAt,
    })
    .returning();
  return { invite: toInviteDto(row!), token, url: `${deps.config.publicUrl}/invite/${token}` };
}

export const createInvite = (
  deps: Pick<AppDeps, 'db' | 'config' | 'now'>,
  adminId: string,
  input: { email?: string | undefined; expiresInHours?: number | undefined },
) => insertInvite(deps, adminId, input);

/** The caller has already checked they administer the group. */
export const createGroupInvite = (
  deps: Pick<AppDeps, 'db' | 'config' | 'now'>,
  userId: string,
  group: { id: string; role: AssignableRole },
  input: { email?: string | undefined; expiresInHours?: number | undefined },
) => insertInvite(deps, userId, { ...input, group });

const toInviteDto = (r: typeof invites.$inferSelect): InviteDto => ({
  id: r.id,
  email: r.email,
  role: r.role,
  expiresAt: r.expiresAt,
  usedAt: r.usedAt,
  createdAt: r.createdAt,
});

/** Instance invites only; group invites are listed by their group. */
export async function listInvites(deps: Pick<AppDeps, 'db'>): Promise<InviteDto[]> {
  const rows = await deps.db
    .select()
    .from(invites)
    .where(isNull(invites.groupId))
    .orderBy(desc(invites.createdAt));
  return rows.map(toInviteDto);
}

export async function listGroupInvites(
  deps: Pick<AppDeps, 'db'>,
  groupId: string,
): Promise<InviteDto[]> {
  const rows = await deps.db
    .select()
    .from(invites)
    .where(eq(invites.groupId, groupId))
    .orderBy(desc(invites.createdAt));
  return rows.map(toInviteDto);
}

export async function revokeInvite(
  deps: Pick<AppDeps, 'db'>,
  id: string,
  groupId: string | null = null,
): Promise<void> {
  const deleted = await deps.db
    .delete(invites)
    .where(
      and(
        eq(invites.id, id),
        isNull(invites.usedAt),
        groupId ? eq(invites.groupId, groupId) : isNull(invites.groupId),
      ),
    )
    .returning({ id: invites.id });
  if (deleted.length === 0) throw new NotFoundError();
}

export interface InviteInfo {
  email: string | null;
  expiresAt: Date;
  group: { name: string; role: AssignableRole } | null;
  /** False when the invitee must log in with an existing account instead. */
  allowsSignup: boolean;
}

/** Public: lets a join page show whether a link is still usable. */
export async function inspectInvite(
  deps: Pick<AppDeps, 'db' | 'now' | 'config'>,
  token: string,
): Promise<InviteInfo> {
  const [row] = await deps.db
    .select({ invite: invites, groupName: groups.name })
    .from(invites)
    .leftJoin(groups, eq(groups.id, invites.groupId))
    .where(
      and(
        eq(invites.tokenHash, hashToken(token)),
        isNull(invites.usedAt),
        gt(invites.expiresAt, deps.now()),
      ),
    );
  if (!row) throw new NotFoundError('Invite is invalid or expired');
  const { invite } = row;
  return {
    email: invite.email,
    expiresAt: invite.expiresAt,
    group: invite.role && row.groupName ? { name: row.groupName, role: invite.role } : null,
    allowsSignup: !invite.groupId || deps.config.groupInviteSignup,
  };
}

async function claimInvite(deps: Pick<AppDeps, 'db' | 'now'>, token: string) {
  const now = deps.now();
  const [claimed] = await deps.db
    .update(invites)
    .set({ usedAt: now })
    .where(
      and(
        eq(invites.tokenHash, hashToken(token)),
        isNull(invites.usedAt),
        gt(invites.expiresAt, now),
      ),
    )
    .returning();
  if (!claimed) throw new NotFoundError('Invite is invalid or expired');
  return claimed;
}

const releaseInvite = (deps: Pick<AppDeps, 'db'>, id: string) =>
  deps.db.update(invites).set({ usedAt: null }).where(eq(invites.id, id));

/** One-time use: the invite is claimed atomically before the user is created. */
export async function acceptInvite(
  deps: Pick<AppDeps, 'db' | 'auth' | 'now' | 'config'>,
  token: string,
  input: Omit<NewUser, 'email'>,
): Promise<UserDto> {
  const info = await inspectInvite(deps, token);
  if (!info.allowsSignup) {
    throw new ForbiddenError('This invite is for an existing account; log in to join');
  }
  const invite = await claimInvite(deps, token);
  try {
    const created = await createUser(deps, {
      ...input,
      ...(invite.email ? { email: invite.email } : {}),
    });
    if (invite.groupId && invite.role)
      await joinGroup(deps, invite.groupId, created.id, invite.role);
    await deps.db.update(invites).set({ usedBy: created.id }).where(eq(invites.id, invite.id));
    return created;
  } catch (err) {
    await releaseInvite(deps, invite.id);
    throw err;
  }
}

/** A logged-in user joins the group an invite points at. */
export async function joinWithInvite(
  deps: Pick<AppDeps, 'db' | 'now' | 'config'>,
  actor: Actor,
  token: string,
): Promise<{ groupId: string; role: GroupRole }> {
  const [row] = await deps.db
    .select()
    .from(invites)
    .where(eq(invites.tokenHash, hashToken(token)));
  if (!row?.groupId || !row.role) throw new NotFoundError('Invite is invalid or expired');
  if (row.email) {
    const me = await getUser(deps, actor.userId);
    if (me.email.toLowerCase() !== row.email) {
      throw new ForbiddenError('This invite is bound to another email address');
    }
  }
  const invite = await claimInvite(deps, token);
  try {
    await joinGroup(deps, invite.groupId!, actor.userId, invite.role!);
    await deps.db.update(invites).set({ usedBy: actor.userId }).where(eq(invites.id, invite.id));
  } catch (err) {
    await releaseInvite(deps, invite.id);
    throw err;
  }
  const role = actor.memberships.find((m) => m.groupId === invite.groupId)?.role;
  return { groupId: invite.groupId!, role: role === 'admin' ? 'admin' : invite.role! };
}

export function assertUsername(username: string): void {
  if (!USERNAME_RE.test(username)) {
    throw new ValidationError('invalid_username', 'Username: 3-30 letters, digits, "_" or "."');
  }
}

/** Administrator only. Personal data goes, memberships go, data the user put in groups stays. */
export async function deleteUser(
  deps: Pick<AppDeps, 'db'>,
  actor: Actor,
  id: string,
): Promise<void> {
  assertAdmin(actor);
  if (id === actor.userId) {
    throw new ConflictError('cannot_delete_self', 'The administrator cannot delete themselves');
  }
  const [target] = await deps.db.select({ id: user.id }).from(user).where(eq(user.id, id));
  if (!target) throw new NotFoundError();
  const [administered] = await deps.db
    .select({ name: groups.name })
    .from(groups)
    .where(eq(groups.createdBy, id))
    .limit(1);
  if (administered) {
    throw new ConflictError(
      'user_administers_groups',
      `The user administers the group "${administered.name}"; it must be deleted first`,
    );
  }
  await deps.db.transaction(async (tx) => {
    await deleteOwnedData(tx, { ownerType: 'user', ownerId: id });
    // Not tied to the user table by a foreign key.
    await tx.delete(apikey).where(eq(apikey.referenceId, id));
    // Cascades: sessions, credentials, settings, memberships, shares, invites, notifications.
    await tx.delete(user).where(eq(user.id, id));
  });
}

const RESET_HOURS = 24;

export interface PasswordResetInfo {
  username: string | null;
  name: string;
  expiresAt: Date;
}

/** Administrator only. Replaces any earlier unused link for the user. */
export async function createPasswordReset(
  deps: Pick<AppDeps, 'db' | 'config' | 'now'>,
  actor: Actor,
  userId: string,
  expiresInHours = RESET_HOURS,
): Promise<{ info: PasswordResetInfo; email: string; token: string; url: string }> {
  assertAdmin(actor);
  const [target] = await deps.db
    .select({ username: user.username, name: user.name, email: user.email })
    .from(user)
    .where(eq(user.id, userId));
  if (!target) throw new NotFoundError();
  const [credential] = await deps.db
    .select({ id: account.id })
    .from(account)
    .where(
      and(
        eq(account.userId, userId),
        eq(account.providerId, 'credential'),
        isNotNull(account.password),
      ),
    );
  if (!credential) {
    throw new ValidationError('no_password', 'This user signs in through an identity provider');
  }
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(deps.now().getTime() + expiresInHours * 3_600_000);
  await deps.db.transaction(async (tx) => {
    await tx
      .delete(passwordResets)
      .where(and(eq(passwordResets.userId, userId), isNull(passwordResets.usedAt)));
    await tx
      .insert(passwordResets)
      .values({ tokenHash: hashToken(token), userId, createdBy: actor.userId, expiresAt });
  });
  return {
    info: { username: target.username, name: target.name, expiresAt },
    email: target.email,
    token,
    url: `${deps.config.publicUrl}/reset/${token}`,
  };
}

/** Public: lets the reset page show whose password it changes and whether the link still works. */
export async function inspectPasswordReset(
  deps: Pick<AppDeps, 'db' | 'now'>,
  token: string,
): Promise<PasswordResetInfo> {
  const [row] = await deps.db
    .select({ username: user.username, name: user.name, expiresAt: passwordResets.expiresAt })
    .from(passwordResets)
    .innerJoin(user, eq(user.id, passwordResets.userId))
    .where(
      and(
        eq(passwordResets.tokenHash, hashToken(token)),
        isNull(passwordResets.usedAt),
        gt(passwordResets.expiresAt, deps.now()),
      ),
    );
  if (!row) throw new NotFoundError('Reset link is invalid or expired');
  return row;
}

/** One-time: the link is claimed atomically, then the password replaced and other sessions ended. */
export async function completePasswordReset(
  deps: Pick<AppDeps, 'db' | 'auth' | 'now'>,
  token: string,
  newPassword: string,
): Promise<void> {
  const [claimed] = await deps.db
    .update(passwordResets)
    .set({ usedAt: deps.now() })
    .where(
      and(
        eq(passwordResets.tokenHash, hashToken(token)),
        isNull(passwordResets.usedAt),
        gt(passwordResets.expiresAt, deps.now()),
      ),
    )
    .returning();
  if (!claimed) throw new NotFoundError('Reset link is invalid or expired');
  try {
    const ctx = await deps.auth.$context;
    await ctx.internalAdapter.updatePassword(claimed.userId, await ctx.password.hash(newPassword));
    await deps.db.delete(session).where(eq(session.userId, claimed.userId));
  } catch (err) {
    await deps.db
      .update(passwordResets)
      .set({ usedAt: null })
      .where(eq(passwordResets.id, claimed.id));
    throw err;
  }
}
