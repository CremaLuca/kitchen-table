import { eq } from 'drizzle-orm';
import type { Language } from '../config';
import type { AppDeps } from '../context';
import { user } from '../db/auth-schema';
import { groups } from '../db/schema';
import type { MailMessage } from '../mailer';
import { getUserSettings } from './settings';

type Deps = Pick<AppDeps, 'db' | 'config' | 'logger' | 'mailer' | 'now'>;

/** Users created without an email get a placeholder address that cannot receive mail. */
const isDeliverable = (email: string) => !email.endsWith('.invalid');

/** Sends one message; a missing SMTP setup or a failure never breaks the request, the link is still returned. */
async function deliver(deps: Deps, message: MailMessage): Promise<boolean> {
  if (!deps.mailer || !isDeliverable(message.to)) return false;
  try {
    await deps.mailer.send(message);
    return true;
  } catch (err) {
    deps.logger.warn({ err }, 'could not send email');
    return false;
  }
}

const TEXT = {
  en: {
    inviteSubject: (inviter: string, app: string) => `${inviter} invited you to ${app}`,
    inviteGroupSubject: (inviter: string, group: string, app: string) =>
      `${inviter} invited you to the group "${group}" on ${app}`,
    inviteBody: (url: string, hours: number) =>
      `Open this link to join. It works once and expires in ${hours} hours:\n\n${url}\n`,
    resetSubject: (app: string) => `Reset your ${app} password`,
    resetBody: (name: string, url: string) =>
      `Hello ${name},\n\nAn administrator created a link to reset your password. It works once:\n\n${url}\n`,
  },
  it: {
    inviteSubject: (inviter: string, app: string) => `${inviter} ti ha invitato su ${app}`,
    inviteGroupSubject: (inviter: string, group: string, app: string) =>
      `${inviter} ti ha invitato nel gruppo "${group}" su ${app}`,
    inviteBody: (url: string, hours: number) =>
      `Apri questo link per partecipare. Funziona una sola volta e scade tra ${hours} ore:\n\n${url}\n`,
    resetSubject: (app: string) => `Reimposta la password di ${app}`,
    resetBody: (name: string, url: string) =>
      `Ciao ${name},\n\nun amministratore ha creato un link per reimpostare la tua password. Funziona una sola volta:\n\n${url}\n`,
  },
} satisfies Record<Language, unknown>;

/** Emails an invite link; the invitee's language is unknown, so the instance default is used. */
export async function sendInviteMail(
  deps: Deps,
  input: {
    to: string | null;
    url: string;
    expiresAt: Date;
    invitedBy: string;
    groupId?: string | null | undefined;
  },
): Promise<boolean> {
  if (!input.to) return false;
  const text = TEXT[deps.config.defaultLanguage];
  const [inviter] = await deps.db
    .select({ name: user.name })
    .from(user)
    .where(eq(user.id, input.invitedBy));
  const app = deps.config.appName;
  const who = inviter?.name ?? app;
  let subject = text.inviteSubject(who, app);
  if (input.groupId) {
    const [group] = await deps.db
      .select({ name: groups.name })
      .from(groups)
      .where(eq(groups.id, input.groupId));
    if (group) subject = text.inviteGroupSubject(who, group.name, app);
  }
  const hours = Math.max(
    1,
    Math.round((input.expiresAt.getTime() - deps.now().getTime()) / 3_600_000),
  );
  return deliver(deps, { to: input.to, subject, text: text.inviteBody(input.url, hours) });
}

/** Emails a password reset link in the language of the user. */
export async function sendResetMail(
  deps: Deps,
  input: { userId: string; to: string; name: string; url: string },
): Promise<boolean> {
  const { language } = await getUserSettings(deps.db, input.userId);
  const text = TEXT[language as Language] ?? TEXT.en;
  return deliver(deps, {
    to: input.to,
    subject: text.resetSubject(deps.config.appName),
    text: text.resetBody(input.name, input.url),
  });
}
