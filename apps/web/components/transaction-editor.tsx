'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useAccounts, useCategories, useCurrencies, useSettings } from '../lib/queries';
import type { PendingTransaction } from '../lib/pending';
import { TransactionForm, type FormDefaults } from './transaction-form';
import { Sheet } from './ui/sheet';

interface OpenOptions {
  transaction?: PendingTransaction;
  defaults?: FormDefaults;
  /** Opened from a list: show a back button that returns to it. */
  back?: boolean;
}

const Context = createContext<(options?: OpenOptions) => void>(() => undefined);

/** Opens the add/edit transaction sheet from anywhere under the provider. */
export const useTransactionEditor = () => useContext(Context);

export function TransactionEditorProvider({ children }: { children: ReactNode }) {
  const t = useTranslations('transaction');
  const [target, setTarget] = useState<(OpenOptions & { key: number }) | null>(null);
  const open = useCallback(
    (options: OpenOptions = {}) => setTarget({ ...options, key: Date.now() }),
    [],
  );
  const close = useCallback(() => setTarget(null), []);
  const value = useMemo(() => open, [open]);

  return (
    <Context.Provider value={value}>
      {children}
      <Sheet
        open={target !== null}
        onOpenChange={(o) => !o && close()}
        title={target?.transaction ? t('edit') : t('add')}
        {...(target?.back ? { onBack: close } : {})}
      >
        {target && (
          <EditorBody
            key={target.key}
            {...(target.transaction ? { transaction: target.transaction } : {})}
            {...(target.defaults ? { defaults: target.defaults } : {})}
            onDone={close}
          />
        )}
      </Sheet>
    </Context.Provider>
  );
}

function EditorBody({
  transaction,
  defaults,
  onDone,
}: Omit<OpenOptions, 'back'> & { onDone: () => void }) {
  const t = useTranslations();
  const settings = useSettings();
  const accounts = useAccounts();
  const currencies = useCurrencies();
  const categories = useCategories();

  if (!settings.data || !accounts.data || !currencies.data || !categories.data) {
    return <p className="text-sm text-muted-foreground">{t('common.loading')}</p>;
  }
  if (accounts.data.length === 0) {
    return (
      <p className="text-sm">
        {t('transaction.noAccounts')}{' '}
        <Link href="/accounts" onClick={onDone} className="text-primary underline">
          {t('nav.accounts')}
        </Link>
      </p>
    );
  }
  return <TransactionForm transaction={transaction} defaults={defaults} onDone={onDone} />;
}
