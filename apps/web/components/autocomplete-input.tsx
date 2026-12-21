'use client';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useKeyboardDismissed } from '../lib/hooks';
import { useSuggestions } from '../lib/queries';
import { cn } from '../lib/utils';
import { Input } from './ui/input';

type Kind = 'name' | 'tag';

interface AutocompleteProps {
  kind: Kind;
  value: string;
  onChange: (value: string) => void;
  /** Called with a picked suggestion instead of `onChange`; the popup then stays open. */
  onPick?: (value: string) => void;
  /** Suggestions to leave out (tags only). */
  exclude?: string[];
  id?: string;
  maxLength?: number;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  onBlur?: () => void;
  placeholder?: string;
  tabIndex?: number;
}

const POPUP_MARGIN = 8;
const POPUP_MIN_HEIGHT = 96;

/**
 * Text input with a suggestion popup above it (the on-screen keyboard covers the space below).
 * Suggestions refresh on every keystroke.
 */
export function AutocompleteInput({
  kind,
  value,
  onChange,
  onPick,
  exclude,
  onKeyDown,
  onBlur,
  ...rest
}: AutocompleteProps) {
  const t = useTranslations('autocomplete');
  const listId = useId();
  const optionId = (i: number) => `${listId}-${i}`;
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [maxHeight, setMaxHeight] = useState<number>();
  const items = useSuggestions(kind, value, exclude);
  const visible = open && items.length > 0;

  const close = useCallback(() => {
    setOpen(false);
    setActive(-1);
  }, []);
  useKeyboardDismissed(open, close);

  // Keep the popup inside the visible area above the field.
  const measure = useCallback(() => {
    const el = input.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top - (window.visualViewport?.offsetTop ?? 0);
    setMaxHeight(Math.max(POPUP_MIN_HEIGHT, top - POPUP_MARGIN));
  }, []);
  useLayoutEffect(() => {
    if (visible) measure();
  }, [visible, measure]);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!visible || !vv) return;
    vv.addEventListener('resize', measure);
    vv.addEventListener('scroll', measure);
    return () => {
      vv.removeEventListener('resize', measure);
      vv.removeEventListener('scroll', measure);
    };
  }, [visible, measure]);

  const pick = (s: string) => {
    setActive(-1);
    if (onPick) {
      onPick(s);
    } else {
      onChange(s);
      close();
    }
    input.current?.focus();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const last = items.length - 1;
    // The first item sits next to the input, so ArrowUp walks further up the list.
    if (e.key === 'ArrowUp' && items.length > 0) {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i >= last ? 0 : i + 1));
    } else if (e.key === 'ArrowDown' && items.length > 0) {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i <= 0 ? last : i - 1));
    } else if (e.key === 'Enter' && visible && active >= 0 && items[active] !== undefined) {
      e.preventDefault();
      pick(items[active]);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      close();
    } else {
      onKeyDown?.(e);
    }
  };

  return (
    <div className="relative">
      <Input
        {...rest}
        ref={input}
        role="combobox"
        aria-expanded={visible}
        aria-controls={visible ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={visible && active >= 0 ? optionId(active) : undefined}
        autoComplete="off"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          close();
          onBlur?.();
        }}
        onKeyDown={handleKeyDown}
      />
      {visible && (
        <ul
          id={listId}
          role="listbox"
          tabIndex={-1}
          aria-label={t('suggestions')}
          style={{ maxHeight }}
          className="absolute inset-x-0 bottom-full z-50 mb-1 flex flex-col-reverse overflow-y-auto rounded-lg border border-border bg-background py-1 shadow-lg"
        >
          {items.map((s, i) => (
            <li
              key={s}
              id={optionId(i)}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()}
              // Keeps an enclosing <label> from forwarding the click to its first button.
              onClick={(e) => {
                e.preventDefault();
                pick(s);
              }}
              className={cn(
                'cursor-pointer truncate px-3 py-2 text-sm hover:bg-muted',
                i === active && 'bg-muted',
              )}
            >
              {s}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Chips plus an autocompleting field; Enter or "," adds the typed tag. */
export function TagInput({
  value,
  onChange,
  id,
  tabIndex,
}: {
  value: string[];
  onChange: (tags: string[]) => void;
  id?: string;
  tabIndex?: number;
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
                tabIndex={tabIndex}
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
        tabIndex={tabIndex}
        value={draft}
        exclude={value}
        onPick={add}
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
