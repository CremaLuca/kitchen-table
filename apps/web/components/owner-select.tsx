'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useOwners } from '../lib/queries';
import type { Owner, OwnerRef } from '../lib/types';
import { sameOwner } from './money';
import { Field } from './ui/field';
import { Select } from './ui/input';

/** Yourself and the groups you can write to; shared users are read-only and never listed. */
export function useWritableOwners(): Owner[] {
  const { data } = useOwners();
  return (data ?? []).filter((o) => o.relation !== 'shared' && o.capabilities.write);
}

/** Yourself and your groups (any role), with the one currently picked; the first until a pick. */
export function useOwnerChoice(): {
  owners: Owner[];
  current: Owner | undefined;
  choose: (o: OwnerRef) => void;
} {
  const { data } = useOwners();
  const owners = (data ?? []).filter((o) => o.relation !== 'shared');
  const [picked, choose] = useState<OwnerRef | null>(null);
  const current = (picked && owners.find((o) => sameOwner(o, picked))) || owners[0];
  return { owners, current, choose };
}

export function useOwnerLabel(): (o: Owner) => string {
  const t = useTranslations('owners');
  return (o) => (o.relation === 'self' ? t('me') : o.name);
}

export function OwnerSelect({
  owners,
  value,
  onChange,
  label,
}: {
  owners: Owner[];
  value: OwnerRef;
  onChange: (owner: OwnerRef) => void;
  label?: string;
}) {
  const t = useTranslations('owners');
  const labelOf = useOwnerLabel();
  const index = owners.findIndex((o) => sameOwner(o, value));
  return (
    <Field label={label ?? t('label')}>
      <Select
        value={String(index)}
        onChange={(e) => {
          const next = owners[Number(e.target.value)];
          if (next) onChange({ ownerType: next.ownerType, ownerId: next.ownerId });
        }}
      >
        {owners.map((o, i) => (
          <option key={`${o.ownerType}:${o.ownerId}`} value={i}>
            {labelOf(o)}
          </option>
        ))}
      </Select>
    </Field>
  );
}
