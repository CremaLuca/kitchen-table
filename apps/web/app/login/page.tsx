'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { ApiError, api, unwrap } from '../../lib/api';

export default function LoginPage() {
  const t = useTranslations();
  const router = useRouter();
  const client = useQueryClient();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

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
    </main>
  );
}
