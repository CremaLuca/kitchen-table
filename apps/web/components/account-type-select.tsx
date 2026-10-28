'use client';

import {
  isBuiltinAccountType,
  ACCOUNT_TYPE_KEYS,
  compareAccountTypes,
  normalizeAccountType,
} from '@kitchen-table/domain';
import { useTranslations } from 'next-intl';
import type { ComponentProps } from 'react';
import { useId, useState } from 'react';
import { useAccounts } from '../lib/queries';
import type { Account, OwnerRef } from '../lib/types';
import { sameOwner } from './money';
import { Input, Select } from './ui/input';

const OTHER = '\u0000other';
const MAX_LENGTH = 50;

/** Translated label for built-in type keys; custom types are shown as typed. */
export function useAccountTypeLabel(): (type: string) => string {
  const t = useTranslations('accounts');
  return (type) => (isBuiltinAccountType(type) ? t(`types.${type}`) : type);
}

/** Account options grouped by type (spec order), oldest first inside a group; leading empty option. */
export function AccountSelect({
  accounts,
  ...props
}: { accounts: Account[] } & Omit<ComponentProps<typeof Select>, 'children'>) {
  const labelOf = useAccountTypeLabel();
  const byType = new Map<string, Account[]>();
  for (const a of accounts) byType.set(a.type, [...(byType.get(a.type) ?? []), a]);
  const createdOrder = (a: Account, b: Account) =>
    Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id);
  return (
    <Select {...props}>
      <option value="" />
      {[...byType.keys()].sort(compareAccountTypes).map((type) => (
        <optgroup key={type} label={labelOf(type)}>
          {byType
            .get(type)!
            .sort(createdOrder)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
        </optgroup>
      ))}
    </Select>
  );
}

/** Built-in types, the owner's custom types, and "Other…" for a new one. */
export function AccountTypeSelect({
  value,
  onChange,
  owner,
  label,
}: {
  value: string;
  onChange: (type: string) => void;
  owner: OwnerRef;
  label: string;
}) {
  const t = useTranslations('accounts');
  const labelOf = useAccountTypeLabel();
  const selectId = useId();
  const accounts = useAccounts().data ?? [];

  const custom = new Set<string>();
  for (const a of accounts) {
    if (sameOwner(a, owner) && !isBuiltinAccountType(a.type)) custom.add(a.type);
  }
  const known = (v: string) => isBuiltinAccountType(v) || custom.has(v);

  const [other, setOther] = useState(() => value !== '' && !known(value));
  const [text, setText] = useState(other ? value : '');

  if (!other && value !== '' && !known(value)) custom.add(value);
  const customSorted = [...custom].sort((a, b) => a.localeCompare(b));

  return (
    <div className="flex flex-col gap-1 text-sm">
      <label htmlFor={selectId} className="text-muted-foreground">
        {label}
      </label>
      <Select
        id={selectId}
        value={other ? OTHER : value}
        onChange={(e) => {
          if (e.target.value === OTHER) {
            setOther(true);
            onChange(normalizeAccountType(text));
          } else {
            setOther(false);
            onChange(e.target.value);
          }
        }}
      >
        {ACCOUNT_TYPE_KEYS.map((k) => (
          <option key={k} value={k}>
            {labelOf(k)}
          </option>
        ))}
        {customSorted.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
        <option value={OTHER}>{t('typeOther')}</option>
      </Select>
      {other && (
        <Input
          aria-label={t('customType')}
          maxLength={MAX_LENGTH}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            onChange(normalizeAccountType(e.target.value));
          }}
        />
      )}
    </div>
  );
}
