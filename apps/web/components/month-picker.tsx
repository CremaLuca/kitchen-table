'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { monthLabel, shiftMonth } from '../lib/calendar';
import { Button } from './ui/button';
import { Input } from './ui/input';

/** Previous / localized heading / month input / next, for a `YYYY-MM` value. */
export function MonthPicker({
  month,
  onChange,
  heading: Heading = 'h2',
}: {
  month: string;
  onChange: (month: string) => void;
  heading?: 'h1' | 'h2';
}) {
  const t = useTranslations('calendar');
  const locale = useLocale();
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon"
        aria-label={t('previous')}
        onClick={() => onChange(shiftMonth(month, -1))}
      >
        <ChevronLeft className="size-5" />
      </Button>
      <Heading className="flex-1 text-center text-lg font-semibold capitalize">
        {monthLabel(month, locale)}
      </Heading>
      <Input
        type="month"
        aria-label={t('pickMonth')}
        value={month}
        onChange={(e) => e.target.value && onChange(e.target.value)}
        className="w-40"
      />
      <Button
        variant="ghost"
        size="icon"
        aria-label={t('next')}
        onClick={() => onChange(shiftMonth(month, 1))}
      >
        <ChevronRight className="size-5" />
      </Button>
    </div>
  );
}
