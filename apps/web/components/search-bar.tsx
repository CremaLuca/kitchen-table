'use client';

import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Input } from './ui/input';
import { cn } from '../lib/utils';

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
  'owner',
] as const;

/** Search field; focusing it lists the keyword filters, picking one inserts it. */
export function SearchBar() {
  const t = useTranslations('search');
  const router = useRouter();
  const params = useSearchParams();
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const optionId = (i: number) => `${listId}-${i}`;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (q) router.push(`/search?q=${encodeURIComponent(q)}`);
    input.current?.blur();
  };

  const insert = (keyword: string) => {
    setQuery((q) => `${q}${q === '' || q.endsWith(' ') ? '' : ' '}_${keyword}:`);
    setActive(-1);
    input.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const last = SEARCH_KEYWORDS.length - 1;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setFocused(true);
      setActive((i) => (i >= last ? 0 : i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setFocused(true);
      setActive((i) => (i <= 0 ? last : i - 1));
    } else if (e.key === 'Enter' && focused && active >= 0) {
      e.preventDefault();
      insert(SEARCH_KEYWORDS[active]!);
    } else if (e.key === 'Escape' && focused) {
      e.preventDefault();
      setFocused(false);
      setActive(-1);
    }
  };

  return (
    <form onSubmit={submit} role="search" className="relative flex-1">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={input}
        type="search"
        role="combobox"
        aria-label={t('label')}
        aria-expanded={focused}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={focused && active >= 0 ? optionId(active) : undefined}
        placeholder={t('placeholder')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setActive(-1);
        }}
        className="pl-9"
      />
      {focused && (
        <div
          id={listId}
          role="listbox"
          aria-label={t('keywords')}
          className="absolute inset-x-0 top-11 z-50 flex flex-wrap gap-1 rounded-lg border border-border bg-background p-2 shadow-lg"
        >
          {SEARCH_KEYWORDS.map((k, i) => (
            <button
              key={k}
              id={optionId(i)}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insert(k)}
              title={t(`hint.${k}`)}
              className={cn(
                'rounded-full bg-muted px-2 py-1 text-xs hover:bg-border',
                i === active && 'ring-2 ring-primary',
              )}
            >
              _{k}:
            </button>
          ))}
          <p className="w-full pt-1 text-xs text-muted-foreground">{t('help')}</p>
        </div>
      )}
    </form>
  );
}
