'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { api, unwrap } from '../../lib/api';
import { useErrorText } from '../../lib/hooks';
import { keys, useAccounts, useMe, useShares } from '../../lib/queries';
import { Button } from '../ui/button';
import { ErrorText, Field } from '../ui/field';
import { Input } from '../ui/input';
import { Section } from './profile';

interface Draft {
  /** Set when changing an existing share; otherwise the user is looked up on submit. */
  recipient: { id: string; label: string } | null;
  lookup: string;
  all: boolean;
  accountIds: string[];
}

const EMPTY: Draft = { recipient: null, lookup: '', all: true, accountIds: [] };

/** Read-only sharing of your personal accounts with other users. */
export function SharingSection() {
  const t = useTranslations('sharing');
  const errorText = useErrorText();
  const client = useQueryClient();
  const me = useMe().data;
  const shares = useShares();
  const accounts = (useAccounts().data ?? []).filter(
    (a) => a.ownerType === 'user' && a.ownerId === me?.id,
  );
  const [draft, setDraft] = useState<Draft>(EMPTY);

  const refresh = () => client.invalidateQueries({ queryKey: keys.shares });

  const save = useMutation({
    mutationFn: async () => {
      const id =
        draft.recipient?.id ??
        (await unwrap(api.POST('/api/v1/users/lookup', { body: { query: draft.lookup.trim() } })))
          .id;
      return unwrap(
        api.PUT('/api/v1/shares/{recipientId}', {
          params: { path: { recipientId: id } },
          body: { accountIds: draft.all ? null : draft.accountIds },
        }),
      );
    },
    onSuccess: async () => {
      setDraft(EMPTY);
      await refresh();
    },
  });

  const remove = useMutation({
    mutationFn: (recipientId: string) =>
      unwrap(api.DELETE('/api/v1/shares/{recipientId}', { params: { path: { recipientId } } })),
    onSuccess: refresh,
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  const toggle = (id: string) =>
    setDraft((d) => ({
      ...d,
      accountIds: d.accountIds.includes(id)
        ? d.accountIds.filter((x) => x !== id)
        : [...d.accountIds, id],
    }));

  const scopeText = (ids: string[] | null) =>
    ids === null
      ? t('allAccounts')
      : ids.map((id) => accounts.find((a) => a.id === id)?.name ?? '').join(', ');

  return (
    <Section title={t('title')}>
      <p className="text-sm text-muted-foreground">{t('hint')}</p>
      {(shares.data ?? []).length === 0 && (
        <p className="text-sm text-muted-foreground">{t('empty')}</p>
      )}
      <ul className="text-sm">
        {(shares.data ?? []).map((s) => (
          <li key={s.userId} className="flex items-center gap-2 py-1">
            <span className="flex-1">
              {s.name} {s.username && <span className="text-muted-foreground">@{s.username}</span>}
              <span className="block text-xs text-muted-foreground">{scopeText(s.accountIds)}</span>
            </span>
            <Button
              variant="ghost"
              onClick={() =>
                setDraft({
                  recipient: { id: s.userId, label: s.name },
                  lookup: '',
                  all: s.accountIds === null,
                  accountIds: s.accountIds ?? [],
                })
              }
            >
              {t('change')}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('stop', { name: s.name })}
              onClick={() => remove.mutate(s.userId)}
            >
              <Trash2 className="size-4" />
            </Button>
          </li>
        ))}
      </ul>

      <form onSubmit={submit} className="flex flex-col gap-3">
        {draft.recipient ? (
          <p className="text-sm">{t('changing', { name: draft.recipient.label })}</p>
        ) : (
          <Field label={t('lookup')}>
            <Input
              required
              value={draft.lookup}
              onChange={(e) => setDraft({ ...draft, lookup: e.target.value })}
            />
          </Field>
        )}
        <fieldset className="flex flex-col gap-1 text-sm">
          <legend className="mb-1">{t('which')}</legend>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="share-scope"
              checked={draft.all}
              onChange={() => setDraft({ ...draft, all: true })}
            />
            {t('allAccounts')}
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="share-scope"
              checked={!draft.all}
              onChange={() => setDraft({ ...draft, all: false })}
            />
            {t('someAccounts')}
          </label>
          {!draft.all &&
            accounts.map((a) => (
              <label key={a.id} className="ml-6 flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.accountIds.includes(a.id)}
                  onChange={() => toggle(a.id)}
                />
                {a.name}
              </label>
            ))}
        </fieldset>
        <ErrorText message={errorText(save.error ?? remove.error)} />
        <div className="flex justify-end gap-2">
          {draft.recipient && (
            <Button type="button" variant="ghost" onClick={() => setDraft(EMPTY)}>
              {t('cancel')}
            </Button>
          )}
          <Button
            type="submit"
            disabled={save.isPending || (!draft.all && draft.accountIds.length === 0)}
          >
            {t('share')}
          </Button>
        </div>
      </form>
    </Section>
  );
}
