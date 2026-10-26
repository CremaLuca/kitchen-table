'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ApiError } from './api';

export function useDebounced<T>(value: T, ms = 200): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return debounced;
}

/** Server error details as ICU values; only plain strings are used. */
function stringValues(details: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (details && typeof details === 'object') {
    for (const [k, v] of Object.entries(details)) if (typeof v === 'string') out[k] = v;
  }
  return out;
}

/**
 * Text for a failed call. Known error codes are translated, other client errors show the
 * server's message, everything else gets a generic text.
 */
export function useErrorText(): (error: unknown) => string | null {
  const t = useTranslations('errors');
  return (error) => {
    if (!error) return null;
    if (error instanceof ApiError) {
      if (error.status === 409 && error.code === 'conflict') return t('conflict');
      if (t.has(`codes.${error.code}`))
        return t(`codes.${error.code}`, stringValues(error.details));
      if (error.status === 409) return t('conflict');
      if (error.status < 500) return error.message;
    }
    return t('generic');
  };
}
