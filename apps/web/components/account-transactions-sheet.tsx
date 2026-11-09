'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { monthOf, shiftDate, shiftMonth } from '../lib/calendar';
import { todayIn } from '../lib/datetime';
import { usePendingOverlay } from '../lib/pending';
import { useSettings, useTransactions } from '../lib/queries';
import type { Account } from '../lib/types';
import { MonthPicker } from './month-picker';
import { useTransactionEditor } from './transaction-editor';
import { TransactionRow } from './transaction-row';
import { Sheet } from './ui/sheet';

/** One account's transactions for a chosen month, newest first. */
export function AccountTransactionsSheet({
  account,
  onClose,
}: {
  account: Account | null;
  onClose: () => void;
}) {
  const t = useTranslations('accounts');
  const timeZone = useSettings().data?.timezone ?? 'UTC';
  const open = useTransactionEditor();
  const [month, setMonth] = useState(() => monthOf(todayIn(timeZone)));
  const accountId = account?.id;

  // Each opening starts on the current month.
  useEffect(() => {
    if (accountId) setMonth(monthOf(todayIn(timeZone)));
  }, [accountId, timeZone]);

  const from = `${month}-01`;
  const to = shiftDate(`${shiftMonth(month, 1)}-01`, -1);
  const { data: stored, isLoading } = useTransactions(from, to, !!accountId, accountId);
  const items = usePendingOverlay(stored, { from, to }, accountId);

  return (
    <Sheet open={account !== null} onOpenChange={(o) => !o && onClose()} title={account?.name ?? ''}>
      <div className="flex flex-col gap-3">
        <MonthPicker month={month} onChange={setMonth} />
        {isLoading && <p className="text-sm text-muted-foreground">…</p>}
        <ul className="flex flex-col">
          {(items ?? []).map((tx) => (
            <TransactionRow
              key={tx.id}
              tx={tx}
              showDate
              hideAccount
              onSelect={(selected) => open({ transaction: selected, back: true })}
            />
          ))}
        </ul>
        {items?.length === 0 && (
          <p className="py-2 text-sm text-muted-foreground">{t('noTransactions')}</p>
        )}
      </div>
    </Sheet>
  );
}
