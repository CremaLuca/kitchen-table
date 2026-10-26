'use client';

import { useId, useState, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useDebounced } from '../lib/hooks';
import { useSuggestions } from '../lib/queries';
import { Input } from './ui/input';

type Kind = 'name' | 'tag' | 'accountType';

interface AutocompleteProps {
  kind: Kind;
  value: string;
  onChange: (value: string) => void;
  id?: string;
  maxLength?: number;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  onBlur?: () => void;
  placeholder?: string;
}

/** Text input with suggestions from `/suggestions` in a native datalist. */
export function AutocompleteInput({ kind, value, onChange, ...rest }: AutocompleteProps) {
  const listId = useId();
  const q = useDebounced(value);
  const { data } = useSuggestions(kind, q);
  return (
    <>
      <Input
        {...rest}
        list={listId}
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <datalist id={listId}>
        {(data ?? []).map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
    </>
  );
}

/** Chips plus an autocompleting field; Enter or "," adds the typed tag. */
export function TagInput({
  value,
  onChange,
  id,
}: {
  value: string[];
  onChange: (tags: string[]) => void;
  id?: string;
}) {
  const t = useTranslations('transaction');
  const [draft, setDraft] = useState('');

  const add = (text: string) => {
    const tag = text.trim().replace(/,$/, '').trim();
    if (tag && !value.includes(tag)) onChange([...value, tag]);
    setDraft('');
  };

  return (
    <div className="flex flex-col gap-2">
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1">
          {value.map((tag) => (
            <li
              key={tag}
              className="flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs"
            >
              {tag}
              <button
                type="button"
                aria-label={t('removeTag', { tag })}
                onClick={() => onChange(value.filter((v) => v !== tag))}
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <AutocompleteInput
        kind="tag"
        id={id}
        value={draft}
        maxLength={50}
        placeholder={t('tagsHint')}
        onChange={(v) => (v.endsWith(',') ? add(v) : setDraft(v))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add(draft);
          }
        }}
        onBlur={() => add(draft)}
      />
    </div>
  );
}
