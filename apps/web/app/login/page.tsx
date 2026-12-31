'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { ApiError, api, unwrap } from '../../lib/api';

export default function LoginPage() {
  const t = useTranslations();
  const router = useRouter();
  const client = useQueryClient();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [callbackError, setCallbackError] = useState(false);

  useEffect(() => {
    setCallbackError(new URLSearchParams(window.location.search).has('oidc'));
  }, []);

  const providers = useQuery({
    queryKey: ['auth-providers'],
    queryFn: () => unwrap(api.GET('/api/v1/auth/providers')),
  });
  const providerLogin = useMutation({
    mutationFn: async (provider: string) => {
      const response = await fetch('/api/auth/sign-in/social', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          provider,
          callbackURL: '/',
          errorCallbackURL: '/login?oidc=error',
          disableRedirect: true,
        }),
      });
      if (!response.ok) throw new Error('Identity provider sign-in failed');
      const body: unknown = await response.json();
      if (!body || typeof body !== 'object' || !('url' in body) || typeof body.url !== 'string') {
        throw new Error('Identity provider did not return a sign-in URL');
      }
      if (!['http:', 'https:'].includes(new URL(body.url).protocol)) {
        throw new Error('Invalid identity provider sign-in URL');
      }
      window.location.assign(body.url);
    },
  });

  const login = useMutation({
    mutationFn: () => unwrap(api.POST('/api/v1/auth/login', { body: { username, password } })),
    onSuccess: async () => {
      await client.invalidateQueries();
      router.push('/');
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate();
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <h1 className="text-2xl font-semibold">{t('common.appName')}</h1>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <h2 className="text-lg">{t('login.title')}</h2>
        <label className="flex flex-col gap-1 text-sm">
          {t('login.username')}
          <Input
            autoComplete="username"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t('login.password')}
          <Input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {login.error && (
          <p role="alert" className="text-sm text-red-600">
            {login.error instanceof ApiError && login.error.status === 401
              ? t('login.invalid')
              : login.error instanceof ApiError && login.error.status === 429
                ? t('login.throttled')
                : t('errors.generic')}
          </p>
        )}
        <Button type="submit" disabled={login.isPending}>
          {t('login.submit')}
        </Button>
      </form>
      {(callbackError || providerLogin.isError || providers.isError) && (
        <p role="alert" className="text-sm text-red-600">
          {t('login.providerError')}
        </p>
      )}
      {providers.data?.map((provider) => (
        <Button
          key={provider.id}
          variant="outline"
          disabled={providerLogin.isPending}
          onClick={() => providerLogin.mutate(provider.id)}
        >
          {t('login.provider', { name: provider.name })}
        </Button>
      ))}
    </main>
  );
}
