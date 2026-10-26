'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '../../../components/ui/button';
import { ErrorText, Field } from '../../../components/ui/field';
import { Input } from '../../../components/ui/input';
import { ApiError, api, unwrap } from '../../../lib/api';
import { useErrorText } from '../../../lib/hooks';

/** Sets a new password through the one-time link an administrator handed over. */
export default function ResetPage() {
  const t = useTranslations('reset');
  const errorText = useErrorText();
  const { token = '' } = useParams<{ token: string }>();
  const [password, setPassword] = useState('');

  const info = useQuery({
    queryKey: ['password-reset', token],
    queryFn: () =>
      unwrap(api.GET('/api/v1/password-resets/{token}', { params: { path: { token } } })),
    retry: false,
  });

  const reset = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/api/v1/password-resets/{token}', {
          params: { path: { token } },
          body: { password },
        }),
      ),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    reset.mutate();
  };

  const invalid = info.error instanceof ApiError && info.error.status === 404;

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      {info.isLoading && <p className="text-sm text-muted-foreground">…</p>}
      {invalid && <p role="alert">{t('invalid')}</p>}
      {reset.isSuccess ? (
        <>
          <p role="status">{t('done')}</p>
          <Link href="/login" className="underline">
            {t('login')}
          </Link>
        </>
      ) : (
        info.isSuccess && (
          <form onSubmit={submit} className="flex flex-col gap-4">
            <p>{t('for', { name: info.data.name })}</p>
            <Field label={t('newPassword')}>
              <Input
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                maxLength={128}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <ErrorText message={errorText(reset.error)} />
            <Button type="submit" disabled={reset.isPending}>
              {t('submit')}
            </Button>
          </form>
        )
      )}
    </main>
  );
}
