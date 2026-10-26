'use client';

import { useLocale } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { LOCALE_COOKIE } from '../lib/locale';
import { useSettings } from '../lib/queries';

/** Applies per-user settings to the page: earning/expense colors and the interface language. */
export function UserPreferences() {
  const { data } = useSettings();
  const locale = useLocale();
  const router = useRouter();

  useEffect(() => {
    if (!data) return;
    const root = document.documentElement.style;
    root.setProperty('--earning', data.earningColor);
    root.setProperty('--expense', data.expenseColor);
  }, [data]);

  useEffect(() => {
    if (!data || data.language === locale) return;
    document.cookie = `${LOCALE_COOKIE}=${data.language}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  }, [data, locale, router]);

  return null;
}
