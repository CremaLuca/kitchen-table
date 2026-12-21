'use client';

import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useMutation } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, GripVertical, Pencil, Search, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent, type ReactNode } from 'react';
import { api, newId, unwrap } from '../../lib/api';
import { useErrorText } from '../../lib/hooks';
import {
  useCategories,
  useCategoryUsage,
  useInvalidateData,
  useReorderCategories,
} from '../../lib/queries';
import type { Category, OwnerRef } from '../../lib/types';
import { cn, searchHref } from '../../lib/utils';
import { sameOwner } from '../money';
import { OwnerSelect, useOwnerChoice } from '../owner-select';
import { Button, buttonVariants } from '../ui/button';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { ErrorText, Field } from '../ui/field';
import { Input, Select } from '../ui/input';
import { Section } from './profile';

const KIND_TEXT = { expense: 'text-expense', earning: 'text-earning' } as const;
const KIND_BORDER = { expense: 'border-expense', earning: 'border-earning' } as const;

function SortableItem({
  id,
  handleLabel,
  showHandle,
  children,
}: {
  id: string;
  handleLabel: string;
  showHandle: boolean;
  children: (handle: ReactNode) => ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });
  const handle = showHandle ? (
    <button
      type="button"
      ref={setActivatorNodeRef}
      aria-label={handleLabel}
      className="inline-flex size-10 cursor-grab touch-none items-center justify-center rounded-md hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      {...attributes}
      {...listeners}
    >
      <GripVertical className="size-4" />
    </button>
  ) : null;
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={isDragging ? 'relative z-10 bg-background shadow-md' : undefined}
    >
      {children(handle)}
    </li>
  );
}

function SortableList({
  ids,
  onReorder,
  children,
  className,
}: {
  ids: string[];
  onReorder: (ids: string[]) => void;
  children: ReactNode;
  className?: string;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    onReorder(arrayMove(ids, from, to));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ul className={className}>{children}</ul>
      </SortableContext>
    </DndContext>
  );
}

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
  const [deleting, setDeleting] = useState<Category | null>(null);
  const usage = useCategoryUsage(deleting?.id ?? '', deleting !== null);
  // If the count cannot be loaded the server still refuses a category in use.
  const usageBlocked = usage.isPending
    ? deleting !== null
    : (usage.data?.transactionCount ?? 0) + (usage.data?.seriesCount ?? 0) > 0;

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

  const reorder = useReorderCategories();
  const saveOrder = (k: Category['kind'], parent: string | null, ids: string[]) =>
    reorder.mutate({
      kind: k,
      parentId: parent,
      ids,
      owner: current && { ownerType: current.ownerType, ownerId: current.ownerId },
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

  const siblingsOf = (c: Category) =>
    categories.filter((x) => x.kind === c.kind && x.parentId === c.parentId && !x.system);

  const move = (c: Category, delta: -1 | 1) => {
    const ids = siblingsOf(c).map((x) => x.id);
    const from = ids.indexOf(c.id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= ids.length) return;
    saveOrder(c.kind, c.parentId, arrayMove(ids, from, to));
  };

  const content = (c: Category, handle: ReactNode) =>
    editing?.id === c.id ? (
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
      <div
        data-kind={c.kind}
        className={cn(
          'flex items-center justify-between border-l-4 pl-2 text-sm',
          KIND_BORDER[c.kind],
        )}
      >
        <span className="flex items-center">
          {handle}
          <span className={cn('font-medium', KIND_TEXT[c.kind])}>{c.name}</span>
        </span>
        <span className="flex">
          <Link
            href={searchHref('category', c.name)}
            aria-label={t('searchCategory')}
            title={t('searchCategory')}
            className={buttonVariants({ variant: 'ghost', size: 'icon' })}
          >
            <Search className="size-4" />
          </Link>
          {!c.system && (c.capabilities.write || c.capabilities.manage) && (
            <>
              {c.capabilities.manage && (
                <>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('moveCategoryUp')}
                    disabled={siblingsOf(c)[0]?.id === c.id}
                    onClick={() => move(c, -1)}
                  >
                    <ChevronUp className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('moveCategoryDown')}
                    disabled={siblingsOf(c).at(-1)?.id === c.id}
                    onClick={() => move(c, 1)}
                  >
                    <ChevronDown className="size-4" />
                  </Button>
                </>
              )}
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
                  onClick={() => setDeleting(c)}
                >
                  <X className="size-4" />
                </Button>
              )}
            </>
          )}
        </span>
      </div>
    );

  const item = (c: Category, extra?: ReactNode) => (
    <SortableItem
      key={c.id}
      id={c.id}
      handleLabel={t('dragCategory')}
      showHandle={c.capabilities.manage && editing?.id !== c.id}
    >
      {(handle) => (
        <>
          {content(c, handle)}
          {extra}
        </>
      )}
    </SortableItem>
  );

  const list = (
    items: Category[],
    k: Category['kind'],
    parent: string | null,
    extra?: (c: Category) => ReactNode,
    className?: string,
  ) => (
    <SortableList
      ids={items.map((c) => c.id)}
      onReorder={(ids) => saveOrder(k, parent, ids)}
      {...(className ? { className } : {})}
    >
      {items.map((c) => item(c, extra?.(c)))}
    </SortableList>
  );

  return (
    <Section title={t('categories')}>
      {owners.length > 1 && current && (
        <OwnerSelect owners={owners} value={current} onChange={choose} />
      )}
      {(['expense', 'earning'] as const).map((k) => {
        const tops = categories.filter((c) => c.kind === k && !c.parentId);
        return (
          <div key={k}>
            <h3 className={cn('text-sm font-medium', KIND_TEXT[k])}>{t(`kind.${k}`)}</h3>
            {list(
              tops.filter((c) => !c.system),
              k,
              null,
              (parent) => {
                const kids = categories.filter((c) => c.parentId === parent.id);
                return kids.length > 0 ? list(kids, k, parent.id, undefined, 'ml-6') : null;
              },
            )}
            <ul>
              {tops
                .filter((c) => c.system)
                .map((c) => (
                  <li key={c.id}>{content(c, null)}</li>
                ))}
            </ul>
          </div>
        );
      })}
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
          <ErrorText message={reorder.isError ? t('reorderFailed') : null} />
          <Button
            type="submit"
            disabled={write.isPending || !current?.capabilities.write}
            className="self-end"
          >
            {t('addCategory')}
          </Button>
        </div>
      </form>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={t('deleteCategoryTitle')}
        description={t('deleteCategoryBody', { name: deleting?.name ?? '' })}
        confirmLabel={t('deleteCategoryConfirm')}
        pending={remove.isPending}
        confirmDisabled={usageBlocked}
        onConfirm={() => {
          if (deleting) remove.mutate(deleting.id, { onSettled: () => setDeleting(null) });
        }}
      >
        {usage.data && usage.data.transactionCount > 0 ? (
          <p role="alert" className="flex flex-col gap-1 text-sm text-red-600">
            {t('categoryHasTransactions', { count: usage.data.transactionCount })}
            {deleting && (
              <Link href={searchHref('category', deleting.name)} className="font-medium underline">
                {t('showTransactions')}
              </Link>
            )}
          </p>
        ) : usage.data && usage.data.seriesCount > 0 ? (
          <p role="alert" className="text-sm text-red-600">
            {t('categoryInSeries')}
          </p>
        ) : usage.data ? (
          <p role="status" className="text-sm text-green-700 dark:text-green-400">
            {t('categoryNoTransactions')}
          </p>
        ) : null}
      </ConfirmDialog>
    </Section>
  );
}
