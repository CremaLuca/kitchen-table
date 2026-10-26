'use client';

import { useTranslations } from 'next-intl';
import { Button } from '../components/ui/button';

/** Root error boundary: shows the failure instead of Next's generic page. */
export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  const t = useTranslations();
  return (
    <div role="alert" className="mx-auto flex max-w-md flex-col items-start gap-2 p-6 text-sm">
      <p className="font-semibold">{t('errors.generic')}</p>
      <p className="break-words text-xs text-muted-foreground">{error.message}</p>
      <Button variant="outline" onClick={reset}>
        {t('common.retry')}
      </Button>
    </div>
  );
}
