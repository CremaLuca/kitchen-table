'use client';

import { useQueryClient } from '@tanstack/react-query';
import { LogOut, Menu, Monitor, Moon, Search, Settings, ShieldCheck, Sun } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useTheme } from 'next-themes';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DropdownMenu } from 'radix-ui';
import { useState, type FormEvent } from 'react';
import { api, unwrap } from '../lib/api';
import { useMe } from '../lib/queries';
import { Input } from './ui/input';

const item =
  'flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm outline-none data-[highlighted]:bg-muted';

export function TopBar() {
  const t = useTranslations('topbar');
  const router = useRouter();
  const client = useQueryClient();
  const { data: me } = useMe();
  const { theme, setTheme } = useTheme();
  const [query, setQuery] = useState('');

  const search = (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (q) router.push(`/search?q=${encodeURIComponent(q)}`);
  };

  const logout = async () => {
    await unwrap(api.POST('/api/v1/auth/logout'));
    client.clear();
    router.push('/login');
  };

  const themes = [
    { value: 'light', label: t('themeLight'), icon: Sun },
    { value: 'dark', label: t('themeDark'), icon: Moon },
    { value: 'system', label: t('themeSystem'), icon: Monitor },
  ] as const;

  return (
    <header className="fixed inset-x-0 top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-background px-3">
      <form onSubmit={search} role="search" className="relative flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          aria-label={t('search')}
          placeholder={t('searchPlaceholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="pl-9"
        />
      </form>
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
            {me?.isAdmin && (
              <DropdownMenu.Item asChild className={item}>
                <Link href="/admin">
                  <ShieldCheck className="size-4" />
                  {t('admin')}
                </Link>
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
            <DropdownMenu.Label className="px-3 py-1 text-xs text-muted-foreground">
              {t('theme')}
            </DropdownMenu.Label>
            <DropdownMenu.RadioGroup value={theme ?? 'system'} onValueChange={setTheme}>
              {themes.map(({ value, label, icon: Icon }) => (
                <DropdownMenu.RadioItem key={value} value={value} className={item}>
                  <Icon className="size-4" />
                  {label}
                  <DropdownMenu.ItemIndicator className="ml-auto">✓</DropdownMenu.ItemIndicator>
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
            <DropdownMenu.Item className={item} onSelect={() => void logout()}>
              <LogOut className="size-4" />
              {t('logout')}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </header>
  );
}
