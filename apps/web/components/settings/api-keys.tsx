'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { api, unwrap } from '../../lib/api';
import { useErrorText } from '../../lib/hooks';
import { keys } from '../../lib/queries';
import { Button } from '../ui/button';
import { ErrorText, Field } from '../ui/field';
import { Input } from '../ui/input';
import { Section } from './profile';

export function ApiKeysSection() {
  const t = useTranslations('settings');
  const locale = useLocale();
  const errorText = useErrorText();
  const client = useQueryClient();
  const [name, setName] = useState('');
  const [days, setDays] = useState('');
  const [created, setCreated] = useState<string | null>(null);

  const list = useQuery({
    queryKey: keys.apiKeys,
    queryFn: () => unwrap(api.GET('/api/v1/api-keys')),
  });

  const create = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/api/v1/api-keys', {
          body: { name: name.trim(), ...(days ? { expiresInDays: Number(days) } : {}) },
        }),
      ),
    onSuccess: async (key) => {
      setCreated(key.key);
      setName('');
      setDays('');
      await client.invalidateQueries({ queryKey: keys.apiKeys });
    },
  });

  const revoke = useMutation({
    mutationFn: (id: string) =>
      unwrap(api.DELETE('/api/v1/api-keys/{id}', { params: { path: { id } } })),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.apiKeys }),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };
  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso));

  return (
    <Section title={t('apiKeys')}>
      {created && (
        <div role="status" className="rounded-md bg-muted p-3 text-sm">
          <p className="mb-1">{t('keyShownOnce')}</p>
          <code className="break-all">{created}</code>
        </div>
      )}
      <ul className="flex flex-col gap-1">
        {(list.data ?? []).map((k) => (
          <li key={k.id} className="flex items-center justify-between gap-2 text-sm">
            <span>
              {k.name} <span className="text-muted-foreground">{k.start}…</span>
              <span className="block text-xs text-muted-foreground">
                {date(k.createdAt)}
                {k.expiresAt ? ` → ${date(k.expiresAt)}` : ''}
              </span>
            </span>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('revoke')}
              onClick={() => revoke.mutate(k.id)}
            >
              <Trash2 className="size-4" />
            </Button>
          </li>
        ))}
      </ul>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('keyName')}>
            <Input
              required
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label={t('keyExpiry')}>
            <Input
              type="number"
              min={1}
              inputMode="numeric"
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
          </Field>
        </div>
        <ErrorText message={errorText(create.error ?? revoke.error)} />
        <Button type="submit" disabled={create.isPending} className="self-end">
          {t('createKey')}
        </Button>
      </form>
    </Section>
  );
}
