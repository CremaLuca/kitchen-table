'use client';

import { Clock } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useAccounts, useCategories, useSettings } from '../lib/queries';
import type { PendingTransaction } from '../lib/pending';
import { Money } from './money';

const NOTE_PREVIEW = 50;

/** First characters of a note on one line, with an ellipsis when cut. */
export function notePreview(notes: string | null): string {
  const chars = Array.from((notes ?? '').replace(/\s+/g, ' ').trim());
  return chars.length > NOTE_PREVIEW ? `${chars.slice(0, NOTE_PREVIEW).join('')}…` : chars.join('');
}

function AmountCell({ tx }: { tx: PendingTransaction }) {
  const amount = BigInt(tx.amount);
  switch (tx.type) {
    case 'expense':
      return <Money amount={-amount} currency={tx.currency} tone="expense" />;
    case 'earning':
      return <Money amount={amount} currency={tx.currency} tone="earning" />;
    case 'adjustment':
      return (
        <Money amount={amount} currency={tx.currency} tone={amount < 0n ? 'expense' : 'earning'} />
      );
    case 'conversion':
      return (
        <span>
          <Money amount={amount} currency={tx.currency} /> →{' '}
          <Money amount={tx.destinationAmount ?? '0'} currency={tx.destinationCurrency ?? ''} />
        </span>
      );
    case 'transfer':
      return <Money amount={amount} currency={tx.currency} />;
  }
}

/** One transaction as a tappable row. */
export function TransactionRow({
  tx,
  onSelect,
  showDate = false,
  hideAccount = false,
}: {
  tx: PendingTransaction;
  onSelect: (tx: PendingTransaction) => void;
  showDate?: boolean;
  /** Leave out the account name; transfers keep both. */
  hideAccount?: boolean;
}) {
  const t = useTranslations('transaction');
  const locale = useLocale();
  const timeZone = useSettings().data?.timezone ?? 'UTC';
  const accounts = useAccounts().data ?? [];
  const categories = useCategories().data ?? [];

  const accountName = (id: string | null) => accounts.find((a) => a.id === id)?.name ?? '';
  const category = categories.find((c) => c.id === tx.categoryId);
  const parent = category?.parentId ? categories.find((c) => c.id === category.parentId) : null;

  const title = tx.name || t(`type.${tx.type}`);
  const subtitle = [
    tx.type === 'transfer'
      ? `${accountName(tx.accountId)} → ${accountName(tx.destinationAccountId)}`
      : hideAccount
        ? ''
        : accountName(tx.accountId),
    parent ? `${parent.name} / ${category?.name}` : category?.name,
    ...tx.tags.map((tag) => `#${tag}`),
  ]
    .filter(Boolean)
    .join(' · ');

  const note = notePreview(tx.notes);

  const when = new Intl.DateTimeFormat(locale, {
    timeZone,
    ...(showDate ? { dateStyle: 'medium' as const } : {}),
    timeStyle: 'short',
  }).format(new Date(tx.occurredAt));

  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(tx)}
        className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-2 text-left hover:bg-muted"
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">
            {title}
            {tx.repetitionId && (
              <span
                role="img"
                aria-label={t('repeat.badge')}
                title={t('repeat.badge')}
                className="ml-1"
              >
                ↻
              </span>
            )}
            {tx.pending && (
              <span
                role="img"
                aria-label={t('pending')}
                title={t('pending')}
                className="ml-1 inline-block align-middle text-muted-foreground"
              >
                <Clock className="size-3" aria-hidden />
              </span>
            )}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {when} · {subtitle}
          </span>
          {note && <span className="block truncate text-xs text-muted-foreground">{note}</span>}
        </span>
        <span className="shrink-0 text-sm">
          <AmountCell tx={tx} />
        </span>
      </button>
    </li>
  );
}
