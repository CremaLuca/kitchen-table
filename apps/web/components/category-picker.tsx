'use client';

import { useTranslations } from 'next-intl';
import { useCategories } from '../lib/queries';
import type { OwnerRef } from '../lib/types';
import { sameOwner } from './money';
import { Field } from './ui/field';
import { Select } from './ui/input';

/** One select listing each category followed by its sub-categories; `value` is the chosen id. */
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

  return (
    <Field label={t('category')}>
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('noCategory')}</option>
        {top.flatMap((parent) => [
          <option key={parent.id} value={parent.id}>
            {parent.name}
          </option>,
          ...all
            .filter((c) => c.parentId === parent.id)
            .map((child) => (
              <option key={child.id} value={child.id}>
                {parent.name} › {child.name}
              </option>
            )),
        ])}
      </Select>
    </Field>
  );
}
