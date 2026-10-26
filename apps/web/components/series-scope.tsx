'use client';

import { useTranslations } from 'next-intl';
import type { Scope } from '../lib/types';
import { Button } from './ui/button';

/** Asks which occurrences of a repeating transaction an edit or delete applies to. */
export function ScopeChoice({
  mode,
  onPick,
  onCancel,
  pending,
}: {
  mode: 'save' | 'delete';
  onPick: (scope: Scope) => void;
  onCancel: () => void;
  pending: boolean;
}) {
  const t = useTranslations('transaction.scope');
  const tc = useTranslations('common');
  return (
    <fieldset className="flex flex-col gap-2" disabled={pending}>
      <legend className="mb-1 text-sm font-medium">
        {mode === 'save' ? t('saveTitle') : t('deleteTitle')}
      </legend>
      <Button variant="outline" onClick={() => onPick('this')}>
        {mode === 'save' ? t('this') : t('skip')}
      </Button>
      <Button variant="outline" onClick={() => onPick('future')}>
        {t('future')}
      </Button>
      <Button variant="outline" onClick={() => onPick('all')}>
        {t('all')}
      </Button>
      <Button variant="ghost" onClick={onCancel}>
        {tc('cancel')}
      </Button>
    </fieldset>
  );
}
