import { useTranslations } from 'next-intl';
import type { TransactionType } from '../lib/types';
import { cn } from '../lib/utils';

const TYPES = ['expense', 'earning', 'transfer', 'conversion'] as const;

export function TransactionTypeTabs({
  value,
  onChange,
}: {
  value: TransactionType;
  onChange: (type: TransactionType) => void;
}) {
  const t = useTranslations('transaction');
  return (
    <div role="tablist" aria-label={t('type.label')} className="grid grid-cols-4 gap-1">
      {TYPES.map((tp) => (
        <button
          key={tp}
          type="button"
          role="tab"
          aria-selected={value === tp}
          onClick={() => onChange(tp)}
          className={cn(
            'rounded-md border border-border px-1 py-2 text-xs font-medium',
            value === tp &&
              (tp === 'expense'
                ? 'border-expense bg-expense text-background'
                : tp === 'earning'
                  ? 'border-earning bg-earning text-background'
                  : 'border-primary bg-primary text-primary-foreground'),
          )}
        >
          {t(`type.${tp}`)}
        </button>
      ))}
    </div>
  );
}
