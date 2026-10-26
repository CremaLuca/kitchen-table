'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { CalendarView } from '../../../components/calendar-view';
import { monthOf } from '../../../lib/calendar';
import { todayIn } from '../../../lib/datetime';
import { useSettings } from '../../../lib/queries';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function CalendarScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const { data: settings } = useSettings();
  if (!settings) return null;

  const requested = params.get('month');
  const month =
    requested && MONTH_RE.test(requested) ? requested : monthOf(todayIn(settings.timezone));
  return (
    <CalendarView
      month={month}
      onMonthChange={(next) => router.replace(`/calendar?month=${next}`)}
    />
  );
}

export default function CalendarPage() {
  return (
    <Suspense>
      <CalendarScreen />
    </Suspense>
  );
}
