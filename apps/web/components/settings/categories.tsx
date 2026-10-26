'use client';

import { useMutation } from '@tanstack/react-query';
import { Pencil, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { api, newId, unwrap } from '../../lib/api';
import { useErrorText } from '../../lib/hooks';
import { useCategories, useInvalidateData } from '../../lib/queries';
import type { Category, OwnerRef } from '../../lib/types';
import { sameOwner } from '../money';
import { OwnerSelect, useOwnerChoice } from '../owner-select';
import { Button } from '../ui/button';
import { ErrorText, Field } from '../ui/field';
import { Input, Select } from '../ui/input';
import { Section } from './profile';

export function CategoriesSection() {
  const t = useTranslations('settings');
  const errorText = useErrorText();
  const invalidate = useInvalidateData();
  const { owners, current, choose } = useOwnerChoice();
  const categories = (useCategories().data ?? []).filter((c) => !current || sameOwner(c, current));
  const [kind, setKind] = useState<'expense' | 'earning'>('expense');
  const [parentId, setParentId] = useState('');
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string; parentId: string } | null>(
    null,
  );

  const write = useMutation({
    mutationFn: (c: {
      id: string;
      kind: Category['kind'];
      name: string;
      parentId: string | null;
      owner?: OwnerRef | undefined;
      updatedAt?: string;
    }) =>
      unwrap(
        api.PUT('/api/v1/categories/{id}', {
          params: { path: { id: c.id } },
          body: {
            ...c.owner,
            kind: c.kind,
            name: c.name,
            parentId: c.parentId,
            ...(c.updatedAt ? { updatedAt: c.updatedAt } : {}),
          },
        }),
      ),
    onSuccess: invalidate,
  });

  const remove = useMutation({
    mutationFn: (id: string) =>
      unwrap(api.DELETE('/api/v1/categories/{id}', { params: { path: { id } } })),
    onSuccess: invalidate,
  });

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!current) return;
    write.mutate(
      {
        id: newId(),
        kind,
        name: name.trim(),
        parentId: parentId || null,
        owner: { ownerType: current.ownerType, ownerId: current.ownerId },
      },
      { onSuccess: () => setName('') },
    );
  };

  const rename = (c: Category) => {
    if (!editing || editing.name.trim() === '') return;
    write.mutate(
      {
        id: c.id,
        kind: c.kind,
        name: editing.name.trim(),
        parentId: editing.parentId || null,
        updatedAt: c.updatedAt,
      },
      { onSuccess: () => setEditing(null) },
    );
  };

  const row = (c: Category, indent: boolean) => (
    <li key={c.id} className={indent ? 'ml-6' : ''}>
      {editing?.id === c.id ? (
        <form
          className="flex gap-2 py-1"
          onSubmit={(e) => {
            e.preventDefault();
            rename(c);
          }}
        >
          <Input
            aria-label={t('categoryName')}
            value={editing.name}
            onChange={(e) => setEditing({ ...editing, name: e.target.value })}
          />
          {/* A category with sub-categories cannot itself get a parent. */}
          {!categories.some((x) => x.parentId === c.id) && (
            <Select
              aria-label={t('parentCategory')}
              value={editing.parentId}
              onChange={(e) => setEditing({ ...editing, parentId: e.target.value })}
            >
              <option value="">{t('noParent')}</option>
              {categories
                .filter((x) => x.kind === c.kind && !x.parentId && !x.system && x.id !== c.id)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </Select>
          )}
          <Button type="submit">{t('rename')}</Button>
        </form>
      ) : (
        <div className="flex items-center justify-between py-1 text-sm">
          <span>{c.name}</span>
          {!c.system && (c.capabilities.write || c.capabilities.manage) && (
            <span className="flex">
              {c.capabilities.write && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('rename')}
                  onClick={() => setEditing({ id: c.id, name: c.name, parentId: c.parentId ?? '' })}
                >
                  <Pencil className="size-4" />
                </Button>
              )}
              {c.capabilities.manage && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('deleteCategory')}
                  onClick={() => remove.mutate(c.id)}
                >
                  <Trash2 className="size-4" />
                </Button>
              )}
            </span>
          )}
        </div>
      )}
    </li>
  );

  return (
    <Section title={t('categories')}>
      {owners.length > 1 && current && (
        <OwnerSelect owners={owners} value={current} onChange={choose} />
      )}
      {(['expense', 'earning'] as const).map((k) => (
        <div key={k}>
          <h3 className="text-sm font-medium text-muted-foreground">{t(`kind.${k}`)}</h3>
          <ul>
            {categories
              .filter((c) => c.kind === k && !c.parentId)
              .flatMap((parent) => [
                row(parent, false),
                ...categories.filter((c) => c.parentId === parent.id).map((c) => row(c, true)),
              ])}
          </ul>
        </div>
      ))}
      <form onSubmit={add} className="grid grid-cols-2 gap-3">
        <Field label={t('categoryKind')}>
          <Select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as 'expense' | 'earning');
              setParentId('');
            }}
          >
            <option value="expense">{t('kind.expense')}</option>
            <option value="earning">{t('kind.earning')}</option>
          </Select>
        </Field>
        <Field label={t('parentCategory')}>
          <Select value={parentId} onChange={(e) => setParentId(e.target.value)}>
            <option value="">{t('noParent')}</option>
            {categories
              .filter((c) => c.kind === kind && !c.parentId && !c.system)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </Select>
        </Field>
        <Field label={t('categoryName')} className="col-span-2">
          <Input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="col-span-2 flex flex-col gap-2">
          <ErrorText message={errorText(write.error ?? remove.error)} />
          <Button
            type="submit"
            disabled={write.isPending || !current?.capabilities.write}
            className="self-end"
          >
            {t('addCategory')}
          </Button>
        </div>
      </form>
    </Section>
  );
}
