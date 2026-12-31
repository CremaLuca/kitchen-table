'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, api, unwrap } from '../../lib/api';
import { useErrorText } from '../../lib/hooks';
import { keys, useMe } from '../../lib/queries';
import type { Settings } from '../../lib/types';
import { Button } from '../ui/button';
import { ErrorText, Field } from '../ui/field';
import { Input, Select } from '../ui/input';
import { Section, SettingsFields } from '../settings/profile';
import { INVITE_HOURS } from '../../lib/utils';

export function AdminView() {
  const t = useTranslations('admin');
  const { data: me } = useMe();
  if (!me?.isAdmin) return <p className="text-sm text-muted-foreground">{t('forbidden')}</p>;
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <UsersSection />
      <InvitesSection />
      <DefaultsSection />
    </div>
  );
}

function UsersSection() {
  const t = useTranslations('admin');
  const errorText = useErrorText();
  const client = useQueryClient();
  const users = useQuery({
    queryKey: keys.adminUsers,
    queryFn: () => unwrap(api.GET('/api/v1/admin/users')),
  });
  const [username, setUsername] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [language, setLanguage] = useState<'en' | 'it'>('en');
  const [resetLink, setResetLink] = useState<{
    name: string;
    url: string;
    emailed: boolean;
  } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const { data: me } = useMe();

  const reset = useMutation({
    mutationFn: (id: string) =>
      unwrap(
        api.POST('/api/v1/admin/users/{id}/password-reset', {
          params: { path: { id } },
          body: {},
        }),
      ),
    onSuccess: (r) => setResetLink({ name: r.name, url: r.url, emailed: r.emailed }),
  });

  const remove = useMutation({
    mutationFn: (id: string) =>
      unwrap(api.DELETE('/api/v1/admin/users/{id}', { params: { path: { id } } })),
    onSuccess: async () => {
      setConfirming(null);
      await client.invalidateQueries({ queryKey: keys.adminUsers });
    },
  });
  // A 409 here is a rule ("administers a group"), not an edit conflict, so show its own text.
  const deleteError =
    remove.error instanceof ApiError && remove.error.status === 409
      ? remove.error.message
      : errorText(remove.error);

  const create = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/api/v1/admin/users', {
          body: {
            username: username.trim(),
            password,
            language,
            ...(name.trim() ? { name: name.trim() } : {}),
          },
        }),
      ),
    onSuccess: async () => {
      setUsername('');
      setName('');
      setPassword('');
      await client.invalidateQueries({ queryKey: keys.adminUsers });
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  return (
    <Section title={t('users')}>
      {resetLink && (
        <div role="status" className="rounded-md bg-muted p-3 text-sm">
          <p className="mb-1">{t('resetShownOnce', { name: resetLink.name })}</p>
          <code className="break-all">{resetLink.url}</code>
          {resetLink.emailed && <p className="mt-1 text-xs">{t('emailSent')}</p>}
        </div>
      )}
      <ul className="text-sm">
        {(users.data ?? []).map((u) => (
          <li key={u.id} className="flex items-center justify-between gap-2 py-1">
            <span className="flex-1">
              {u.name} {u.username && <span className="text-muted-foreground">@{u.username}</span>}
            </span>
            {u.isAdmin && <span className="text-xs text-muted-foreground">{t('adminBadge')}</span>}
            {confirming === u.id ? (
              <>
                <span className="text-xs">{t('deleteWarning')}</span>
                <Button
                  variant="outline"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(u.id)}
                >
                  {t('deleteConfirm')}
                </Button>
                <Button variant="ghost" onClick={() => setConfirming(null)}>
                  {t('cancel')}
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="ghost"
                  aria-label={t('resetPasswordOf', { name: u.name })}
                  disabled={reset.isPending}
                  onClick={() => reset.mutate(u.id)}
                >
                  <KeyRound className="size-4" />
                  {t('resetPassword')}
                </Button>
                {u.id !== me?.id && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('deleteUserOf', { name: u.name })}
                    onClick={() => setConfirming(u.id)}
                  >
                    <X className="size-4" />
                  </Button>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
      <ErrorText message={deleteError ?? errorText(reset.error)} />
      <form onSubmit={submit} className="grid grid-cols-2 gap-3">
        <Field label={t('username')}>
          <Input
            required
            minLength={3}
            maxLength={30}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </Field>
        <Field label={t('displayName')}>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('password')}>
          <Input
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Field label={t('language')}>
          <Select value={language} onChange={(e) => setLanguage(e.target.value as 'en' | 'it')}>
            <option value="en">English</option>
            <option value="it">Italiano</option>
          </Select>
        </Field>
        <div className="col-span-2 flex flex-col gap-2">
          <ErrorText message={errorText(create.error)} />
          <Button type="submit" disabled={create.isPending} className="self-end">
            {t('createUser')}
          </Button>
        </div>
      </form>
    </Section>
  );
}

function InvitesSection() {
  const t = useTranslations('admin');
  const tc = useTranslations('common');
  const locale = useLocale();
  const errorText = useErrorText();
  const client = useQueryClient();
  const [hours, setHours] = useState('24');
  const [email, setEmail] = useState('');
  const [created, setCreated] = useState<{ url: string; emailed: boolean } | null>(null);

  const invites = useQuery({
    queryKey: keys.adminInvites,
    queryFn: () => unwrap(api.GET('/api/v1/admin/invites')),
  });
  const refresh = () => client.invalidateQueries({ queryKey: keys.adminInvites });

  const create = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/api/v1/admin/invites', {
          body: {
            ...(hours ? { expiresInHours: Number(hours) } : {}),
            ...(email.trim() ? { email: email.trim() } : {}),
          },
        }),
      ),
    onSuccess: async (invite) => {
      setCreated({ url: invite.url, emailed: invite.emailed });
      setEmail('');
      await refresh();
    },
  });

  const revoke = useMutation({
    mutationFn: (id: string) =>
      unwrap(api.DELETE('/api/v1/admin/invites/{id}', { params: { path: { id } } })),
    onSuccess: refresh,
  });

  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(iso),
    );

  return (
    <Section title={t('invites')}>
      {created && (
        <div role="status" className="rounded-md bg-muted p-3 text-sm">
          <p className="mb-1">{t('inviteShownOnce')}</p>
          <code className="break-all">{created.url}</code>
          {created.emailed && <p className="mt-1 text-xs">{t('emailSent')}</p>}
        </div>
      )}
      <ul className="text-sm">
        {(invites.data ?? []).map((i) => (
          <li key={i.id} className="flex items-center justify-between py-1">
            <span>
              {i.email && <span className="mr-2">{i.email}</span>}
              {i.usedAt
                ? t('used', { date: date(i.usedAt) })
                : t('expires', { date: date(i.expiresAt) })}
            </span>
            {!i.usedAt && (
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('revoke')}
                onClick={() => revoke.mutate(i.id)}
              >
                <X className="size-4" />
              </Button>
            )}
          </li>
        ))}
      </ul>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <Field label={t('inviteEmail')} className="min-w-48 flex-[2]">
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label={t('expiresInHours')} className="flex-1">
          <Select value={hours} onChange={(e) => setHours(e.target.value)}>
            {INVITE_HOURS.map((h) => (
              <option key={h} value={h}>
                {tc('hours', { count: h })}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" disabled={create.isPending}>
          {t('createInvite')}
        </Button>
      </form>
      <ErrorText message={errorText(create.error ?? revoke.error)} />
    </Section>
  );
}

type Draft = Omit<Settings, 'updatedAt'>;

function DefaultsSection() {
  const t = useTranslations('admin');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const client = useQueryClient();
  const defaults = useQuery({
    queryKey: keys.adminDefaults,
    queryFn: () => unwrap(api.GET('/api/v1/admin/default-settings')),
  });
  const [draft, setDraft] = useState<Draft | null>(null);

  useEffect(() => {
    if (defaults.data && !draft) {
      const { updatedAt: _ignored, ...rest } = defaults.data;
      setDraft(rest);
    }
  }, [defaults.data, draft]);

  const save = useMutation({
    mutationFn: (body: Draft) => unwrap(api.PUT('/api/v1/admin/default-settings', { body })),
    onSuccess: (saved) => client.setQueryData(keys.adminDefaults, saved),
  });

  if (!draft) return null;
  return (
    <Section title={t('defaults')}>
      <p className="text-sm text-muted-foreground">{t('defaultsHint')}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(draft);
        }}
        className="flex flex-col gap-3"
      >
        <SettingsFields draft={draft} onChange={setDraft} />
        <ErrorText message={errorText(save.error)} />
        <Button type="submit" disabled={save.isPending} className="self-end">
          {tc('save')}
        </Button>
      </form>
    </Section>
  );
}
