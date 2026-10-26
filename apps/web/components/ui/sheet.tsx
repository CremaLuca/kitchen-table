'use client';

import { ChevronLeft, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Dialog } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Shows a back arrow in the header when set. */
  onBack?: () => void;
  children: ReactNode;
}

/** Bottom sheet on phones, centered dialog from the `md` breakpoint up. */
export function Sheet({ open, onOpenChange, title, onBack, children }: SheetProps) {
  const t = useTranslations('common');
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content
          aria-describedby={undefined}
          className={cn(
            'fixed z-50 flex max-h-[90dvh] flex-col overflow-hidden bg-background shadow-xl',
            'inset-x-0 bottom-0 rounded-t-2xl',
            'md:inset-auto md:left-1/2 md:top-1/2 md:w-full md:max-w-lg md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl',
          )}
        >
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <div className="flex min-w-0 items-center gap-1">
              {onBack && (
                <button
                  type="button"
                  aria-label={t('back')}
                  onClick={onBack}
                  className="rounded-md p-1 hover:bg-muted"
                >
                  <ChevronLeft className="size-5" />
                </button>
              )}
              <Dialog.Title className="text-base font-semibold">{title}</Dialog.Title>
            </div>
            <Dialog.Close aria-label={t('close')} className="rounded-md p-1 hover:bg-muted">
              <X className="size-5" />
            </Dialog.Close>
          </div>
          <div className="overflow-y-auto p-4">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
