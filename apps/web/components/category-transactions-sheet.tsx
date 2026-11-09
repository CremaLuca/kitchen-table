'use client';

import { useTranslations } from 'next-intl';
import { useStatisticsTransactions } from '../lib/queries';
import { useTransactionEditor } from './transaction-editor';
import { TransactionRow } from './transaction-row';
import { Sheet } from './ui/sheet';

export interface CategoryTarget {
  name: string;
  kind: 'expense' | 'earning';
  /** Null = uncategorized. */
  categoryId: string | null;
}

/** Transactions behind a statistics row, for the page's range, currency and owner filter. */
export function CategoryTransactionsSheet({
  target,
  currency,
  from,
  to,
  onClose,
}: {
  target: CategoryTarget | null;
  currency: string;
  from: string;
  to: string;
  onClose: () => void;
}) {
  const t = useTranslations('statistics');
  const open = useTransactionEditor();
  const { data, isLoading } = useStatisticsTransactions(
    target ? { currency, from, to, kind: target.kind, categoryId: target.categoryId } : null,
  );

  return (
    <Sheet
      open={target !== null}
      onOpenChange={(o) => !o && onClose()}
      title={target ? t('listTitle', { name: target.name, from, to }) : ''}
    >
      {isLoading && <p className="text-sm text-muted-foreground">…</p>}
      <ul className="flex flex-col">
        {(data?.items ?? []).map((tx) => (
          <TransactionRow
            key={tx.id}
            tx={tx}
            showDate
            onSelect={(selected) => open({ transaction: selected, back: true })}
          />
        ))}
      </ul>
      {data?.items.length === 0 && (
        <p className="py-2 text-sm text-muted-foreground">{t('listEmpty')}</p>
      )}
    </Sheet>
  );
}
