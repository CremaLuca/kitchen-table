'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { ApiError, api, unwrap } from '../lib/api';
import { useErrorText } from '../lib/hooks';
import { keys, useGroup, useGroupInvites, useGroupMembers } from '../lib/queries';
import type { Group } from '../lib/types';
import { Section } from './settings/profile';
import { Button } from './ui/button';
import { ConfirmDialog } from './ui/confirm-dialog';
import { ErrorText, Field } from './ui/field';
import { Input, Select } from './ui/input';
import { INVITE_HOURS } from '../lib/utils';

type Assignable = 'editor' | 'viewer';
const ASSIGNABLE: Assignable[] = ['viewer', 'editor'];

export function GroupDetail({ id }: { id: string }) {
  const t = useTranslations('groups');
  const group = useGroup(id);
  if (group.error instanceof ApiError && group.error.status === 404) {
    return <p className="text-sm text-muted-foreground">{t('notFound')}</p>;
  }
  if (!group.data) return null;
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <Link href="/groups" className="text-sm text-muted-foreground underline">
        {t('all')}
      </Link>
      <Header group={group.data} />
      <MembersSection group={group.data} />
      {group.data.role === 'admin' && <InvitesSection groupId={id} />}
      <DangerSection group={group.data} />
    </div>
  );
}

function Header({ group }: { group: Group }) {
  const t = useTranslations('groups');
  const errorText = useErrorText();
  const client = useQueryClient();
  const [name, setName] = useState(group.name);
  const rename = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT('/api/v1/groups/{id}', {
          params: { path: { id: group.id } },
          body: { name: name.trim() },
        }),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.data }),
  });

  if (group.role !== 'admin') {
    return (
      <div>
        <h1 className="text-xl font-semibold">{group.name}</h1>
        <p className="text-xs text-muted-foreground">{t(`role.${group.role}`)}</p>
      </div>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        rename.mutate();
      }}
      className="flex items-end gap-3"
    >
      <Field label={t('name')} className="flex-1">
        <Input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Button
        type="submit"
        variant="outline"
        disabled={rename.isPending || name.trim() === '' || name.trim() === group.name}
      >
        {t('rename')}
      </Button>
      <ErrorText message={errorText(rename.error)} />
    </form>
  );
}

function MembersSection({ group }: { group: Group }) {
  const t = useTranslations('groups');
  const errorText = useErrorText();
  const client = useQueryClient();
  const members = useGroupMembers(group.id);
  const isAdmin = group.role === 'admin';
  const [lookup, setLookup] = useState('');
  const [role, setRole] = useState<Assignable>('editor');

  const refresh = () => client.invalidateQueries({ queryKey: keys.groupMembers(group.id) });

  const add = useMutation({
    mutationFn: async () => {
      const found = await unwrap(
        api.POST('/api/v1/users/lookup', { body: { query: lookup.trim() } }),
      );
      return unwrap(
        api.POST('/api/v1/groups/{id}/members', {
          params: { path: { id: group.id } },
          body: { userId: found.id, role },
        }),
      );
    },
    onSuccess: async () => {
      setLookup('');
      await refresh();
    },
  });

  const change = useMutation({
    mutationFn: (v: { userId: string; role: Assignable }) =>
      unwrap(
        api.PUT('/api/v1/groups/{id}/members/{userId}', {
          params: { path: { id: group.id, userId: v.userId } },
          body: { role: v.role },
        }),
      ),
    onSuccess: refresh,
  });

  const remove = useMutation({
    mutationFn: (userId: string) =>
      unwrap(
        api.DELETE('/api/v1/groups/{id}/members/{userId}', {
          params: { path: { id: group.id, userId } },
        }),
      ),
    onSuccess: refresh,
  });

  return (
    <Section title={t('members')}>
      <ul className="text-sm">
        {(members.data ?? []).map((m) => (
          <li key={m.userId} className="flex items-center gap-2 py-1">
            <span className="flex-1">
              {m.name} {m.username && <span className="text-muted-foreground">@{m.username}</span>}
            </span>
            {isAdmin && m.role !== 'admin' ? (
              <>
                <Select
                  aria-label={t('memberRole', { name: m.name })}
                  className="w-auto"
                  value={m.role}
                  onChange={(e) =>
                    change.mutate({ userId: m.userId, role: e.target.value as Assignable })
                  }
                >
                  {ASSIGNABLE.map((r) => (
                    <option key={r} value={r}>
                      {t(`role.${r}`)}
                    </option>
                  ))}
                </Select>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('removeMember', { name: m.name })}
                  onClick={() => remove.mutate(m.userId)}
                >
                  <Trash2 className="size-4" />
                </Button>
              </>
            ) : (
              <span className="text-xs text-muted-foreground">{t(`role.${m.role}`)}</span>
            )}
          </li>
        ))}
      </ul>
      {isAdmin && (
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            add.mutate();
          }}
          className="grid grid-cols-[1fr_auto_auto] items-end gap-3"
        >
          <Field label={t('lookup')}>
            <Input required value={lookup} onChange={(e) => setLookup(e.target.value)} />
          </Field>
          <Field label={t('inviteRole')}>
            <Select value={role} onChange={(e) => setRole(e.target.value as Assignable)}>
              {ASSIGNABLE.map((r) => (
                <option key={r} value={r}>
                  {t(`role.${r}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Button type="submit" disabled={add.isPending}>
            {t('add')}
          </Button>
        </form>
      )}
      <ErrorText message={errorText(add.error ?? change.error ?? remove.error)} />
    </Section>
  );
}

function InvitesSection({ groupId }: { groupId: string }) {
  const t = useTranslations('groups');
  const tc = useTranslations('common');
  const locale = useLocale();
  const errorText = useErrorText();
  const client = useQueryClient();
  const invites = useGroupInvites(groupId, true);
  const [role, setRole] = useState<Assignable>('editor');
  const [email, setEmail] = useState('');
  const [hours, setHours] = useState('24');
  const [created, setCreated] = useState<{ url: string; emailed: boolean } | null>(null);

  const refresh = () => client.invalidateQueries({ queryKey: keys.groupInvites(groupId) });

  const create = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/api/v1/groups/{id}/invites', {
          params: { path: { id: groupId } },
          body: {
            role,
            ...(email.trim() ? { email: email.trim() } : {}),
            ...(hours ? { expiresInHours: Number(hours) } : {}),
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
    mutationFn: (inviteId: string) =>
      unwrap(
        api.DELETE('/api/v1/groups/{id}/invites/{inviteId}', {
          params: { path: { id: groupId, inviteId } },
        }),
      ),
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
          <li key={i.id} className="flex items-center justify-between gap-2 py-1">
            <span>
              {i.role && t(`role.${i.role}`)} {i.email && `· ${i.email} `}·{' '}
              {i.usedAt ? t('used') : t('expires', { date: date(i.expiresAt) })}
            </span>
            {!i.usedAt && (
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('revokeInvite')}
                onClick={() => revoke.mutate(i.id)}
              >
                <Trash2 className="size-4" />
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
        className="grid grid-cols-2 gap-3"
      >
        <Field label={t('inviteRole')}>
          <Select value={role} onChange={(e) => setRole(e.target.value as Assignable)}>
            {ASSIGNABLE.map((r) => (
              <option key={r} value={r}>
                {t(`role.${r}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('inviteHours')}>
          <Select value={hours} onChange={(e) => setHours(e.target.value)}>
            {INVITE_HOURS.map((h) => (
              <option key={h} value={h}>
                {tc('hours', { count: h })}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('inviteEmail')} className="col-span-2">
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <div className="col-span-2 flex flex-col gap-2">
          <ErrorText message={errorText(create.error ?? revoke.error)} />
          <Button type="submit" disabled={create.isPending} className="self-end">
            {t('createInvite')}
          </Button>
        </div>
      </form>
    </Section>
  );
}

function DangerSection({ group }: { group: Group }) {
  const t = useTranslations('groups');
  const errorText = useErrorText();
  const router = useRouter();
  const client = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const isAdmin = group.role === 'admin';

  const done = useMutation({
    mutationFn: () =>
      isAdmin
        ? unwrap(api.DELETE('/api/v1/groups/{id}', { params: { path: { id: group.id } } }))
        : unwrap(api.POST('/api/v1/groups/{id}/leave', { params: { path: { id: group.id } } })),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: keys.data });
      router.push('/groups');
    },
  });

  return (
    <Section title={isAdmin ? t('delete') : t('leave')}>
      {isAdmin && <p className="text-sm text-muted-foreground">{t('deleteWarning')}</p>}
      <ErrorText message={errorText(done.error)} />
      {isAdmin ? (
        <>
          <Button variant="danger" onClick={() => setDeleting(true)}>
            {t('delete')}
          </Button>
          <ConfirmDialog
            open={deleting}
            onOpenChange={setDeleting}
            title={t('deleteDialogTitle')}
            description={t('deleteDialogBody')}
            confirmLabel={t('deleteConfirm')}
            pending={done.isPending}
            onConfirm={() => done.mutate()}
          />
        </>
      ) : confirm ? (
        <Button variant="outline" onClick={() => done.mutate()} disabled={done.isPending}>
          {t('leaveConfirm')}
        </Button>
      ) : (
        <Button variant="outline" onClick={() => setConfirm(true)}>
          {t('leave')}
        </Button>
      )}
    </Section>
  );
}
