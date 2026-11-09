'use client';

import { localDateOf } from '@kitchen-table/domain';
import { useEffect, useMemo, useState } from 'react';
import { pendingWrites, QUEUE_EVENT, type QueuedWrite } from './offline';
import { useMe, useSettings } from './queries';
import type { Transaction, TransactionInput } from './types';

/** A transaction as the views show it; `pending` marks one with offline changes not yet synced. */
export type PendingTransaction = Transaction & { pending?: 'new' | 'edit' };

/** The offline writes of the signed-in user, kept current as the queue changes. */
export function usePendingWrites(): QueuedWrite[] {
  const userId = useMe().data?.id;
  const [writes, setWrites] = useState<QueuedWrite[]>([]);

  useEffect(() => {
    if (!userId) {
      setWrites([]);
      return;
    }
    const load = () => void pendingWrites(userId).then(setWrites, () => setWrites([]));
    load();
    window.addEventListener(QUEUE_EVENT, load);
    return () => window.removeEventListener(QUEUE_EVENT, load);
  }, [userId]);

  return writes;
}

/** What a queued create or edit will look like once stored; `base` is the stored version, if any. */
export function fromInput(
  id: string,
  input: TransactionInput,
  base: Transaction | undefined,
  at: string,
): PendingTransaction {
  const transfer = input.type === 'transfer';
  const conversion = input.type === 'conversion';
  return {
    id,
    type: input.type,
    occurredAt: input.occurredAt,
    currency: input.currency,
    // A balance adjustment given a target keeps its stored difference until the server derives it.
    amount: input.amount ?? base?.amount ?? '0',
    name: input.name ?? null,
    notes: input.notes ?? null,
    tags: input.tags ?? [],
    accountId: input.accountId,
    destinationAccountId: transfer ? input.destinationAccountId : null,
    fee: transfer ? (input.fee ?? null) : null,
    destinationCurrency: conversion ? input.destinationCurrency : null,
    destinationAmount: conversion ? (input.destinationAmount ?? base?.destinationAmount ?? null) : null,
    rate: conversion ? (input.rate ?? base?.rate ?? null) : null,
    categoryId: 'categoryId' in input ? (input.categoryId ?? null) : null,
    repetitionId: base?.repetitionId ?? null,
    occurrenceDate: base?.occurrenceDate ?? null,
    detached: base?.detached ?? false,
    repeat: input.repeat
      ? {
          frequency: input.repeat.frequency,
          interval: input.repeat.interval ?? 1,
          endDate: input.repeat.endDate ?? null,
        }
      : (base?.repeat ?? null),
    createdBy: base?.createdBy ?? null,
    createdAt: base?.createdAt ?? at,
    // Keeps the version the edit was based on; a transaction not stored yet has none.
    updatedAt: base?.updatedAt ?? at,
    pending: base ? 'edit' : 'new',
  };
}

interface Overlay {
  /** Local-date window; unsaved creates inside it are added to the list. */
  range?: { from: string; to: string };
  /** Keep only transactions of this account (as source or destination). */
  accountId?: string;
  timeZone: string;
}

/**
 * Applies queued offline writes to a list read from the server: deleted ones disappear, edited
 * ones show their new values, and (with a `range`) created ones that fall in the window appear.
 */
export function overlayPending(
  items: Transaction[],
  writes: QueuedWrite[],
  { range, accountId, timeZone }: Overlay,
): PendingTransaction[] {
  if (writes.length === 0) return items;
  const left = new Map(writes.map((w) => [w.id, w]));
  const inRange = (iso: string) => {
    if (!range) return true;
    const day = localDateOf(new Date(iso), timeZone);
    return day >= range.from && day <= range.to;
  };
  const inAccount = (tx: Transaction) =>
    !accountId || tx.accountId === accountId || tx.destinationAccountId === accountId;
  const out: PendingTransaction[] = [];
  for (const tx of items) {
    const w = left.get(tx.id);
    left.delete(tx.id);
    if (!w) out.push(tx);
    else if (!w.delete) {
      const merged = fromInput(tx.id, w.transaction, tx, w.clientUpdatedAt);
      if (inRange(merged.occurredAt) && inAccount(merged)) out.push(merged);
    }
  }
  if (range) {
    for (const w of left.values()) {
      if (w.delete) continue;
      const created = fromInput(w.id, w.transaction, undefined, w.clientUpdatedAt);
      if (inRange(created.occurredAt) && inAccount(created)) out.push(created);
    }
  }
  return out.sort(
    (a, b) =>
      new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime() || b.id.localeCompare(a.id),
  );
}

/** `items` with this device's unsynced changes applied; see `overlayPending`. */
export function usePendingOverlay(
  items: Transaction[] | undefined,
  range?: { from: string; to: string },
  accountId?: string,
): PendingTransaction[] | undefined {
  const writes = usePendingWrites();
  const timeZone = useSettings().data?.timezone ?? 'UTC';
  const from = range?.from;
  const to = range?.to;
  return useMemo(
    () =>
      items &&
      overlayPending(items, writes, {
        timeZone,
        ...(from !== undefined && to !== undefined ? { range: { from, to } } : {}),
        ...(accountId ? { accountId } : {}),
      }),
    [items, writes, timeZone, from, to, accountId],
  );
}
