'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { OwnerFilterContext, ownerKey } from './owner-filter-context';
import { useOwners } from './queries';

/** The "whose data" checkbox choice, remembered per user in this browser. It only narrows; the server never widens it. */
export function OwnerFilterProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const storageKey = `kt.owners.${userId}`;
  const [stored, setStored] = useState<string[] | null>(null);
  const [ready, setReady] = useState(false);
  const owners = useOwners().data;

  useEffect(() => {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
      if (Array.isArray(parsed) && parsed.every((k) => typeof k === 'string')) {
        setStored(parsed as string[]);
      }
    } catch {
      // Unreadable storage: show everything.
    }
    setReady(true);
  }, [storageKey]);

  const setSelected = useCallback(
    (next: string[] | null) => {
      setStored(next);
      try {
        if (next === null) localStorage.removeItem(storageKey);
        else localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Not persisted; still applies for this session.
      }
    },
    [storageKey],
  );

  // Owners that went away (left a group, revoked share) drop out of the choice.
  const selected = useMemo(() => {
    if (stored === null || !owners) return stored;
    const known = new Set(owners.map(ownerKey));
    return stored.filter((k) => known.has(k));
  }, [stored, owners]);

  const value = useMemo(
    () => ({ selected, setSelected, param: selected?.join(','), ready }),
    [selected, setSelected, ready],
  );
  return <OwnerFilterContext.Provider value={value}>{children}</OwnerFilterContext.Provider>;
}
