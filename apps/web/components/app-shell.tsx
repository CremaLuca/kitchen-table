'use client';

import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Tooltip } from 'radix-ui';
import { useEffect, type ReactNode } from 'react';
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

const SHORTCUT = 'n';

/** True when a bare key press belongs to the focused field or an open dialog. */
function isShortcutBlocked(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat || e.defaultPrevented) {
    return true;
  }
  const target = e.target;
  if (target instanceof HTMLElement) {
    if (target.isContentEditable || target.closest('input, textarea, select')) return true;
  }
  return document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
}

export function AddButton() {
  const t = useTranslations('transaction');
  const open = useTransactionEditor();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== SHORTCUT || isShortcutBlocked(e)) return;
      e.preventDefault();
      open();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  return (
    <Tooltip.Provider delayDuration={1000}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <button
            type="button"
            aria-label={t('add')}
            aria-keyshortcuts={SHORTCUT.toUpperCase()}
            onClick={() => open()}
            className="fixed bottom-20 right-4 z-30 grid size-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg hover:opacity-90 md:bottom-6 md:right-6"
          >
            <Plus className="size-6" />
          </button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="left"
            sideOffset={8}
            className="z-50 flex items-center gap-2 rounded-md bg-foreground px-2 py-1 text-xs text-background shadow-md"
          >
            {t('add')}
            <kbd className="rounded border border-background/40 px-1 font-mono">
              {SHORTCUT.toUpperCase()}
            </kbd>
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
