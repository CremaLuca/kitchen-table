'use client';

import { useQueryClient } from '@tanstack/react-query';
import { LogOut, Menu, Settings, ShieldCheck, Users } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DropdownMenu } from 'radix-ui';
import { Suspense } from 'react';
import { logout } from '../lib/logout';
import { useMe } from '../lib/queries';
import { notify } from '../lib/toast';
import { OwnerFilterSelect } from './owner-filter-select';
import { SearchBar } from './search-bar';

const item =
  'flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm outline-none data-[highlighted]:bg-muted';

export function TopBar() {
  const t = useTranslations('topbar');
  const router = useRouter();
  const client = useQueryClient();
  const { data: me } = useMe();

  const signOut = async () => {
    try {
      const url = await logout();
      client.clear();
      if (url) window.location.assign(url);
      else router.push('/login');
    } catch {
      notify('errors.generic');
    }
  };

  return (
    <header className="fixed inset-x-0 top-0 z-40 flex h-14 items-center gap-2 border-b border-border bg-background px-3">
      <Suspense fallback={<div className="flex-1" />}>
        <SearchBar />
      </Suspense>
      <OwnerFilterSelect />
      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          aria-label={t('menu')}
          className="grid size-10 place-items-center rounded-md hover:bg-muted"
        >
          <Menu className="size-5" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={4}
            className="z-50 min-w-48 rounded-lg border border-border bg-background p-1 shadow-lg"
          >
            <DropdownMenu.Item asChild className={item}>
              <Link href="/settings">
                <Settings className="size-4" />
                {t('settings')}
              </Link>
            </DropdownMenu.Item>
            <DropdownMenu.Item asChild className={item}>
              <Link href="/groups">
                <Users className="size-4" />
                {t('groups')}
              </Link>
            </DropdownMenu.Item>
            {me?.isAdmin && (
              <DropdownMenu.Item asChild className={item}>
                <Link href="/admin">
                  <ShieldCheck className="size-4" />
                  {t('admin')}
                </Link>
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
            <DropdownMenu.Item className={item} onSelect={() => void signOut()}>
              <LogOut className="size-4" />
              {t('logout')}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </header>
  );
}
