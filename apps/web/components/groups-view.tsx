'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Users } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { api, unwrap } from '../lib/api';
import { useErrorText } from '../lib/hooks';
import { keys, useGroups } from '../lib/queries';
import { Button } from './ui/button';
import { ErrorText, Field } from './ui/field';
import { Input } from './ui/input';

export function GroupsView() {
  const t = useTranslations('groups');
  const errorText = useErrorText();
  const client = useQueryClient();
  const groups = useGroups();
  const [name, setName] = useState('');

  const create = useMutation({
    mutationFn: () => unwrap(api.POST('/api/v1/groups', { body: { name: name.trim() } })),
    onSuccess: async () => {
      setName('');
      await client.invalidateQueries({ queryKey: keys.data });
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      {groups.data?.length === 0 && <p className="text-sm text-muted-foreground">{t('empty')}</p>}
      <ul className="flex flex-col gap-2">
        {(groups.data ?? []).map((g) => (
          <li key={g.id}>
            <Link
              href={`/groups/${g.id}`}
              className="flex items-center gap-3 rounded-lg border border-border p-3 hover:bg-muted"
            >
              <Users className="size-5 text-muted-foreground" />
              <span className="flex-1 font-medium">{g.name}</span>
              <span className="text-xs text-muted-foreground">{t(`role.${g.role}`)}</span>
            </Link>
          </li>
        ))}
      </ul>
      <form onSubmit={submit} className="flex items-end gap-3">
        <Field label={t('name')} className="flex-1">
          <Input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Button type="submit" disabled={create.isPending || name.trim() === ''}>
          {t('create')}
        </Button>
      </form>
      <ErrorText message={errorText(create.error)} />
    </div>
  );
}
