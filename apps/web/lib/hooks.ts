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

/** Text for a failed call: the server's message for client errors, a generic one otherwise. */
export function useErrorText(): (error: unknown) => string | null {
  const t = useTranslations('errors');
  return (error) => {
    if (!error) return null;
    if (error instanceof ApiError && error.status === 409) return t('conflict');
    if (error instanceof ApiError && error.status < 500) return error.message;
    return t('generic');
  };
}
