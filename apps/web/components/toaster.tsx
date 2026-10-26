'use client';

import { useTranslations } from 'next-intl';
import { dismiss, useToasts } from '../lib/toast';

export function Toaster() {
  const t = useTranslations();
  const toasts = useToasts();
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-14 z-50 flex flex-col items-center gap-2 px-4"
    >
      {toasts.map((toast) => (
        <button
          key={toast.id}
          type="button"
          onClick={() => dismiss(toast.id)}
          className="pointer-events-auto max-w-md rounded-md bg-foreground px-4 py-2 text-sm text-background shadow-lg"
        >
          {t(toast.messageKey)}
        </button>
      ))}
    </div>
  );
}
