'use client';

import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useMe } from '../lib/queries';
import { OwnerFilterProvider } from '../lib/owner-filter';
import { MainNav } from './main-nav';
import { OfflineSync } from './offline-sync';
import { TransactionEditorProvider, useTransactionEditor } from './transaction-editor';
import { TopBar } from './top-bar';
import { UserPreferences } from './user-preferences';

/** Client-side auth guard plus the chrome shared by every signed-in screen. */
export function AppShell({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const { data: me } = useMe();

  // A 401 on /me redirects to /login (see query-client); until then show nothing.
  if (!me) {
    return <p className="p-6 text-sm text-muted-foreground">{t('common.loading')}</p>;
  }

  return (
    <OwnerFilterProvider userId={me.id}>
      <TransactionEditorProvider>
        <UserPreferences />
        <OfflineSync />
        <TopBar />
        <MainNav />
        <main className="px-3 pb-24 pt-16 md:pl-56 md:pr-4 md:pb-6">{children}</main>
        <AddButton />
      </TransactionEditorProvider>
    </OwnerFilterProvider>
  );
}

function AddButton() {
  const t = useTranslations('transaction');
  const open = useTransactionEditor();
  return (
    <button
      type="button"
      aria-label={t('add')}
      onClick={() => open()}
      className="fixed bottom-20 right-4 z-30 grid size-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg hover:opacity-90 md:bottom-6 md:right-6"
    >
      <Plus className="size-6" />
    </button>
  );
}
