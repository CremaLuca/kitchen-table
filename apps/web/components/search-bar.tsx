'use client';

import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { Input } from './ui/input';

export const SEARCH_KEYWORDS = [
  'name',
  'note',
  'tag',
  'type',
  'account',
  'category',
  'amount',
  'date',
  'currency',
] as const;

/** Search field; focusing it lists the keyword filters, tapping one inserts it. */
export function SearchBar() {
  const t = useTranslations('search');
  const router = useRouter();
  const params = useSearchParams();
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [focused, setFocused] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (q) router.push(`/search?q=${encodeURIComponent(q)}`);
    input.current?.blur();
  };

  const insert = (keyword: string) => {
    setQuery((q) => `${q}${q === '' || q.endsWith(' ') ? '' : ' '}${keyword}:`);
    input.current?.focus();
  };

  return (
    <form onSubmit={submit} role="search" className="relative flex-1">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={input}
        type="search"
        aria-label={t('label')}
        placeholder={t('placeholder')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className="pl-9"
      />
      {focused && (
        <div
          role="listbox"
          aria-label={t('keywords')}
          className="absolute inset-x-0 top-11 z-50 flex flex-wrap gap-1 rounded-lg border border-border bg-background p-2 shadow-lg"
        >
          {SEARCH_KEYWORDS.map((k) => (
            <button
              key={k}
              type="button"
              role="option"
              aria-selected={false}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insert(k)}
              title={t(`hint.${k}`)}
              className="rounded-full bg-muted px-2 py-1 text-xs hover:bg-border"
            >
              {k}:
            </button>
          ))}
          <p className="w-full pt-1 text-xs text-muted-foreground">{t('help')}</p>
        </div>
      )}
    </form>
  );
}
