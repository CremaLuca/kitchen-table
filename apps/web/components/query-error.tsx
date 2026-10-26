'use client';

import { useTranslations } from 'next-intl';
import { useErrorText } from '../lib/hooks';
import { Button } from './ui/button';

/** Shared load-failure state with a retry button. */
export function QueryError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const t = useTranslations();
  const errorText = useErrorText();
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-2 rounded-lg border border-expense/50 p-3 text-sm"
    >
      <p>{t('errors.loadFailed')}</p>
      <p className="text-xs text-muted-foreground">{errorText(error)}</p>
      <Button variant="outline" onClick={onRetry}>
        {t('common.retry')}
      </Button>
    </div>
  );
}
