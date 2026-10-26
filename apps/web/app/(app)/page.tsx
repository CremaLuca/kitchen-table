'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useSettings } from '../../lib/queries';

/** The landing route sends the user to their configured default view. */
export default function Home() {
  const t = useTranslations('common');
  const router = useRouter();
  const { data } = useSettings();

  useEffect(() => {
    if (data) router.replace(`/${data.defaultView}`);
  }, [data, router]);

  return <p className="text-sm text-muted-foreground">{t('loading')}</p>;
}
