'use client';

import { Check, Filter } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { DropdownMenu } from 'radix-ui';
import { useOwnerFilter, ownerKey } from '../lib/owner-filter-context';
import { useOwners } from '../lib/queries';
import { useOwnerLabel } from './owner-select';

/** Checkbox menu choosing whose data the views show: yourself, your groups and users who shared with you. */
export function OwnerFilterSelect() {
  const t = useTranslations('owners');
  const labelOf = useOwnerLabel();
  const { data: owners } = useOwners();
  const { selected, setSelected } = useOwnerFilter();

  if (!owners || owners.length < 2) return null;
  const all = owners.map(ownerKey);
  const checked = (key: string) => selected === null || selected.includes(key);
  const narrowed = selected !== null && selected.length < all.length;

  const toggle = (key: string) => {
    const current = selected ?? all;
    const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
    // Never end up showing nothing; "only me" is reached by unchecking the others.
    if (next.length === 0) return;
    setSelected(all.every((k) => next.includes(k)) ? null : next);
  };

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label={t('filter')}
        className="relative grid size-10 shrink-0 place-items-center rounded-md hover:bg-muted"
      >
        <Filter className="size-5" />
        {narrowed && (
          <span aria-hidden className="absolute right-2 top-2 size-2 rounded-full bg-primary" />
        )}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          className="z-50 min-w-52 rounded-lg border border-border bg-background p-1 shadow-lg"
        >
          <DropdownMenu.Label className="px-3 py-1 text-xs text-muted-foreground">
            {t('filterHint')}
          </DropdownMenu.Label>
          {owners.map((o) => {
            const key = ownerKey(o);
            return (
              <DropdownMenu.CheckboxItem
                key={key}
                checked={checked(key)}
                onCheckedChange={() => toggle(key)}
                onSelect={(e) => e.preventDefault()}
                className="flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm outline-none data-[highlighted]:bg-muted"
              >
                <span className="grid size-4 place-items-center rounded border border-border">
                  <DropdownMenu.ItemIndicator>
                    <Check className="size-3" />
                  </DropdownMenu.ItemIndicator>
                </span>
                <span className="flex-1">{labelOf(o)}</span>
                {o.relation === 'shared' && (
                  <span className="text-xs text-muted-foreground">{t('shared')}</span>
                )}
              </DropdownMenu.CheckboxItem>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
