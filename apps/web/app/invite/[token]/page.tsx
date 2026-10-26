'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Button } from '../../../components/ui/button';
import { ErrorText, Field } from '../../../components/ui/field';
import { Input } from '../../../components/ui/input';
import { ApiError, api, unwrap } from '../../../lib/api';
import { useErrorText } from '../../../lib/hooks';
import { keys } from '../../../lib/queries';

/** Inspects the one-time link; a logged-in user joins the group, anyone else creates an account. */
export default function InvitePage() {
  const t = useTranslations('invite');
  const tg = useTranslations('groups');
  const errorText = useErrorText();
  const router = useRouter();
  const client = useQueryClient();
  const locale = useLocale() as 'en' | 'it';
  const { token = '' } = useParams<{ token: string }>();
  const [username, setUsername] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');

  const invite = useQuery({
    queryKey: ['invite', token],
    queryFn: () => unwrap(api.GET('/api/v1/invites/{token}', { params: { path: { token } } })),
    retry: false,
  });
  const me = useQuery({
    queryKey: keys.me,
    queryFn: () => unwrap(api.GET('/api/v1/me')),
    retry: false,
  });

  const joinGroup = useMutation({
    mutationFn: () => unwrap(api.POST('/api/v1/join/{token}', { params: { path: { token } } })),
    onSuccess: async (joined) => {
      await client.invalidateQueries({ queryKey: keys.data });
      router.push(`/groups/${joined.groupId}`);
    },
  });

  const join = useMutation({
    mutationFn: async () => {
      await unwrap(
        api.POST('/api/v1/invites/{token}/accept', {
          params: { path: { token } },
          body: {
            username: username.trim(),
            password,
            language: locale,
            ...(name.trim() ? { name: name.trim() } : {}),
          },
        }),
      );
      await unwrap(
        api.POST('/api/v1/auth/login', { body: { username: username.trim(), password } }),
      );
    },
    onSuccess: async () => {
      await client.invalidateQueries();
      router.push('/');
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    join.mutate();
  };

  const invalid = invite.error instanceof ApiError && invite.error.status === 404;
  const group = invite.data?.group ?? null;
  const loggedIn = me.isSuccess;

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      {(invite.isLoading || me.isLoading) && <p className="text-sm text-muted-foreground">…</p>}
      {invalid && <p role="alert">{t('invalid')}</p>}
      {invite.isSuccess && group && (
        <p>{t('group', { group: group.name, role: tg(`role.${group.role}`) })}</p>
      )}
      {invite.isSuccess && !me.isLoading && group && loggedIn && (
        <>
          <ErrorText message={errorText(joinGroup.error)} />
          <Button onClick={() => joinGroup.mutate()} disabled={joinGroup.isPending}>
            {t('joinNow')}
          </Button>
        </>
      )}
      {invite.isSuccess && !me.isLoading && !loggedIn && !invite.data.allowsSignup && (
        <p>
          {t('existingOnly')}{' '}
          <Link href="/login" className="underline">
            {t('login')}
          </Link>
        </p>
      )}
      {invite.isSuccess && !me.isLoading && !(group && loggedIn) && invite.data.allowsSignup && (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Field label={t('username')}>
            <Input
              autoComplete="username"
              required
              minLength={3}
              maxLength={30}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </Field>
          <Field label={t('name')}>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t('password')}>
            <Input
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <ErrorText message={errorText(join.error)} />
          <Button type="submit" disabled={join.isPending}>
            {t('submit')}
          </Button>
          {group && (
            <p className="text-sm text-muted-foreground">
              {t('haveAccount')}{' '}
              <Link href="/login" className="underline">
                {t('login')}
              </Link>
            </p>
          )}
        </form>
      )}
    </main>
  );
}
