'use client';

import { useSyncExternalStore } from 'react';

export interface Toast {
  id: number;
  /** Key under the `errors` / `common` message namespaces, e.g. "errors.conflict". */
  messageKey: string;
}

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function notify(messageKey: string, ms = 5000): void {
  const toast = { id: nextId++, messageKey };
  toasts = [...toasts, toast];
  emit();
  setTimeout(() => dismiss(toast.id), ms);
}

export function dismiss(id: number): void {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const useToasts = () =>
  useSyncExternalStore(
    subscribe,
    () => toasts,
    () => toasts,
  );
