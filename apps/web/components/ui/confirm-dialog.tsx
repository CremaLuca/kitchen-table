'use client';

import { useTranslations } from 'next-intl';
import { Dialog } from 'radix-ui';
import type { ReactNode } from 'react';
import { Button } from './button';

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  pending?: boolean;
  /** Focus the confirm button instead of the first control. */
  autoFocusConfirm?: boolean;
  /** Extra content under the description, e.g. a status line. */
  children?: ReactNode;
  confirmDisabled?: boolean;
  onConfirm: () => void;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  pending,
  autoFocusConfirm,
  children,
  confirmDisabled,
  onConfirm,
}: ConfirmDialogProps) {
  const t = useTranslations('common');
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content
          onOpenAutoFocus={(e) => {
            if (!autoFocusConfirm) return;
            e.preventDefault();
            (e.currentTarget as HTMLElement).querySelector<HTMLElement>('[data-confirm]')?.focus();
          }}
          className="fixed left-1/2 top-1/2 z-50 flex w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-2xl bg-background p-4 shadow-xl">
          <Dialog.Title className="text-base font-semibold">{title}</Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground">
            {description}
          </Dialog.Description>
          {children}
          <div className="flex justify-end gap-2">
            <Dialog.Close asChild>
              <Button variant="outline">{t('cancel')}</Button>
            </Dialog.Close>
            <Button
              variant="danger"
              data-confirm
              disabled={pending || confirmDisabled}
              onClick={onConfirm}
            >
              {confirmLabel}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
