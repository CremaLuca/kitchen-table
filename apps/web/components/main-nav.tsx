'use client';

import { CalendarDays, Landmark, PieChart, PiggyBank } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '../lib/utils';

export const TABS = [
  { view: 'calendar', icon: CalendarDays },
  { view: 'budget', icon: PiggyBank },
  { view: 'statistics', icon: PieChart },
  { view: 'accounts', icon: Landmark },
] as const;

/** Bottom tabs on phones, a left rail from the `md` breakpoint up. */
export function MainNav() {
  const t = useTranslations('nav');
  const pathname = usePathname();
  return (
    <nav
      aria-label={t('main')}
      className="fixed inset-x-0 bottom-0 z-30 flex border-t border-border bg-background md:inset-y-0 md:right-auto md:top-14 md:w-52 md:flex-col md:gap-1 md:border-r md:border-t-0 md:p-2"
    >
      {TABS.map(({ view, icon: Icon }) => {
        const active = pathname === `/${view}`;
        return (
          <Link
            key={view}
            href={`/${view}`}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex flex-1 flex-col items-center gap-0.5 py-2 text-xs md:flex-none md:flex-row md:gap-3 md:rounded-md md:px-3 md:text-sm',
              active ? 'font-semibold text-primary md:bg-muted' : 'text-muted-foreground',
            )}
          >
            <Icon className="size-5" />
            {t(view)}
          </Link>
        );
      })}
    </nav>
  );
}
