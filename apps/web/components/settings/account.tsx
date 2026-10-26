'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { api, unwrap } from '../../lib/api';
import { useErrorText } from '../../lib/hooks';
import { useOwnerFilter } from '../../lib/owner-filter-context';
import { Button } from '../ui/button';
import { ErrorText, Field } from '../ui/field';
import { Input } from '../ui/input';
import { Section } from './profile';

export function PasswordSection() {
  const t = useTranslations('settings');
  const errorText = useErrorText();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');

  const change = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/api/v1/auth/password', {
          body: { currentPassword: current, newPassword: next },
        }),
      ),
    onSuccess: () => {
      setCurrent('');
      setNext('');
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    change.mutate();
  };

  return (
    <Section title={t('password')}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Field label={t('currentPassword')}>
          <Input
            type="password"
            autoComplete="current-password"
            required
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </Field>
        <Field label={t('newPassword')}>
          <Input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
        </Field>
        <ErrorText message={errorText(change.error)} />
        {change.isSuccess && (
          <p role="status" className="text-sm text-muted-foreground">
            {t('passwordChanged')}
          </p>
        )}
        <Button type="submit" disabled={change.isPending} className="self-end">
          {t('changePassword')}
        </Button>
      </form>
    </Section>
  );
}

export function SessionSection() {
  const t = useTranslations('settings');
  const router = useRouter();
  const client = useQueryClient();

  const logout = useMutation({
    mutationFn: () => unwrap(api.POST('/api/v1/auth/logout')),
    onSuccess: () => {
      client.clear();
      router.push('/login');
    },
  });

  return (
    <Section title={t('session')}>
      <Button variant="outline" onClick={() => logout.mutate()} className="self-start">
        {t('logout')}
      </Button>
    </Section>
  );
}

export function ExportSection() {
  const t = useTranslations('settings');
  const { param } = useOwnerFilter();
  const href = `/api/v1/transactions/export.csv${
    param === undefined ? '' : `?owners=${encodeURIComponent(param)}`
  }`;
  return (
    <Section title={t('export')}>
      <p className="text-sm text-muted-foreground">{t('exportHint')}</p>
      <a
        href={href}
        download
        className="inline-flex h-10 items-center self-start rounded-md border border-border px-4 text-sm font-medium hover:bg-muted"
      >
        {t('exportCsv')}
      </a>
    </Section>
  );
}
