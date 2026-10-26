'use client';

import { useTranslations } from 'next-intl';
import { useCategories } from '../lib/queries';
import type { OwnerRef } from '../lib/types';
import { sameOwner } from './money';
import { Field } from './ui/field';
import { Select } from './ui/input';

/** Category and optional sub-category selects; `value` is the most specific chosen id. */
export function CategoryPicker({
  kind,
  value,
  onChange,
  owner,
}: {
  kind: 'expense' | 'earning';
  value: string;
  onChange: (id: string) => void;
  /** Categories belong to the account's owner; only those can be assigned. */
  owner?: OwnerRef | undefined;
}) {
  const t = useTranslations('transaction');
  const { data: everything = [] } = useCategories();
  const all = owner ? everything.filter((c) => sameOwner(c, owner)) : everything;
  const top = all.filter((c) => c.kind === kind && !c.parentId && !c.system);
  const selected = all.find((c) => c.id === value);
  const parentId = selected ? (selected.parentId ?? selected.id) : '';
  const children = all.filter((c) => c.parentId === parentId);

  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label={t('category')}>
        <Select value={parentId} onChange={(e) => onChange(e.target.value)}>
          <option value="">{t('noCategory')}</option>
          {top.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('subCategory')}>
        <Select
          value={selected?.parentId ? selected.id : ''}
          disabled={children.length === 0}
          onChange={(e) => onChange(e.target.value || parentId)}
        >
          <option value="">{t('noCategory')}</option>
          {children.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}
