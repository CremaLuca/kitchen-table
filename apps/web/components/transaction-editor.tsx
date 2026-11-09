'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { useAccounts, useCategories, useCurrencies, useSettings } from '../lib/queries';
import type { PendingTransaction } from '../lib/pending';
import { TransactionForm, type FormDefaults } from './transaction-form';
import { ConfirmDialog } from './ui/confirm-dialog';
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
  const [discarding, setDiscarding] = useState(false);
  const dirty = useRef(false);
  const open = useCallback((options: OpenOptions = {}) => {
    dirty.current = false;
    setTarget({ ...options, key: Date.now() });
  }, []);
  const close = useCallback(() => {
    setDiscarding(false);
    setTarget(null);
  }, []);
  // Closing by X, Esc, backdrop or back asks first when typed input would be lost.
  const requestClose = () => (dirty.current ? setDiscarding(true) : close());
  const value = useMemo(() => open, [open]);

  return (
    <Context.Provider value={value}>
      {children}
      <Sheet
        open={target !== null}
        onOpenChange={(o) => !o && requestClose()}
        title={target?.transaction ? t('edit') : t('add')}
        {...(target?.back ? { onBack: requestClose } : {})}
      >
        {target && (
          <EditorBody
            key={target.key}
            {...(target.transaction ? { transaction: target.transaction } : {})}
            {...(target.defaults ? { defaults: target.defaults } : {})}
            dirtyRef={dirty}
            onDone={close}
          />
        )}
      </Sheet>
      <ConfirmDialog
        open={discarding}
        onOpenChange={setDiscarding}
        title={t('discard.title')}
        description={t('discard.description')}
        confirmLabel={t('discard.confirm')}
        autoFocusConfirm
        onConfirm={close}
      />
    </Context.Provider>
  );
}

function EditorBody({
  transaction,
  defaults,
  dirtyRef,
  onDone,
}: Omit<OpenOptions, 'back'> & { dirtyRef: MutableRefObject<boolean>; onDone: () => void }) {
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
  return (
    <TransactionForm
      transaction={transaction}
      defaults={defaults}
      dirtyRef={dirtyRef}
      onDone={onDone}
    />
  );
}
