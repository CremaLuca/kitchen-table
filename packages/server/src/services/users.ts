import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import type { AppDeps } from '../context';
import { user } from '../db/auth-schema';
import { invites, userSettings } from '../db/schema';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import type { Language } from '../config';

export const USERNAME_RE = /^[a-zA-Z0-9_.]{3,30}$/;
const DEFAULT_INVITE_HOURS = 72;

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
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

export async function createInvite(
  deps: Pick<AppDeps, 'db' | 'config' | 'now'>,
  adminId: string,
  input: { email?: string | undefined; expiresInHours?: number | undefined },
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
      createdBy: adminId,
      expiresAt,
    })
    .returning();
  return { invite: toInviteDto(row!), token, url: `${deps.config.publicUrl}/invite/${token}` };
}

const toInviteDto = (r: typeof invites.$inferSelect): InviteDto => ({
  id: r.id,
  email: r.email,
  expiresAt: r.expiresAt,
  usedAt: r.usedAt,
  createdAt: r.createdAt,
});

export async function listInvites(deps: Pick<AppDeps, 'db'>): Promise<InviteDto[]> {
  const rows = await deps.db.select().from(invites).orderBy(desc(invites.createdAt));
  return rows.map(toInviteDto);
}

export async function revokeInvite(deps: Pick<AppDeps, 'db'>, id: string): Promise<void> {
  const deleted = await deps.db
    .delete(invites)
    .where(and(eq(invites.id, id), isNull(invites.usedAt)))
    .returning({ id: invites.id });
  if (deleted.length === 0) throw new NotFoundError();
}

/** Public: lets a join page show whether a link is still usable. */
export async function inspectInvite(
  deps: Pick<AppDeps, 'db' | 'now'>,
  token: string,
): Promise<{ email: string | null; expiresAt: Date }> {
  const [row] = await deps.db
    .select()
    .from(invites)
    .where(
      and(
        eq(invites.tokenHash, hashToken(token)),
        isNull(invites.usedAt),
        gt(invites.expiresAt, deps.now()),
      ),
    );
  if (!row) throw new NotFoundError('Invite is invalid or expired');
  return { email: row.email, expiresAt: row.expiresAt };
}

/** One-time use: the invite is claimed atomically before the user is created. */
export async function acceptInvite(
  deps: Pick<AppDeps, 'db' | 'auth' | 'now'>,
  token: string,
  input: Omit<NewUser, 'email'>,
): Promise<UserDto> {
  const now = deps.now();
  const claimed = await deps.db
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
  const invite = claimed[0];
  if (!invite) throw new NotFoundError('Invite is invalid or expired');
  try {
    const created = await createUser(deps, {
      ...input,
      ...(invite.email ? { email: invite.email } : {}),
    });
    await deps.db.update(invites).set({ usedBy: created.id }).where(eq(invites.id, invite.id));
    return created;
  } catch (err) {
    await deps.db.update(invites).set({ usedAt: null }).where(eq(invites.id, invite.id));
    throw err;
  }
}

export function assertUsername(username: string): void {
  if (!USERNAME_RE.test(username)) {
    throw new ValidationError('invalid_username', 'Username: 3-30 letters, digits, "_" or "."');
  }
}
