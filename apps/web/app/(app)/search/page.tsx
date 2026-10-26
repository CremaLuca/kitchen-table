'use client';

import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Suspense, useMemo } from 'react';
import { useErrorText } from '../../../lib/hooks';
import { usePendingOverlay } from '../../../lib/pending';
import { useSearch } from '../../../lib/queries';
import { useTransactionEditor } from '../../../components/transaction-editor';
import { TransactionRow } from '../../../components/transaction-row';
import { Button } from '../../../components/ui/button';
import { ErrorText } from '../../../components/ui/field';

function Results() {
  const t = useTranslations('search');
  const errorText = useErrorText();
  const q = useSearchParams().get('q') ?? '';
  const open = useTransactionEditor();
  const search = useSearch(q);
  const stored = useMemo(() => search.data?.pages.flatMap((p) => p.items) ?? [], [search.data]);
  // Offline edits and deletes show up; created ones cannot be matched against the query here.
  const items = usePendingOverlay(stored) ?? [];

  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-xl font-semibold">{t('results', { q })}</h1>
      <ErrorText message={errorText(search.error)} />
      {search.isSuccess && items.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('empty')}</p>
      )}
      <ul className="flex flex-col">
        {items.map((tx) => (
          <TransactionRow key={tx.id} tx={tx} showDate onSelect={(x) => open({ transaction: x })} />
        ))}
      </ul>
      {search.hasNextPage && (
        <Button
          variant="outline"
          disabled={search.isFetchingNextPage}
          onClick={() => void search.fetchNextPage()}
        >
          {t('more')}
        </Button>
      )}
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense>
      <Results />
    </Suspense>
  );
}
