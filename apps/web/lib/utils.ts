import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

export const INVITE_HOURS = [1, 8, 24, 48] as const;

/** Link to the search page for `_keyword: value`; the value is quoted so spaces survive. */
export const searchHref = (keyword: 'category' | 'currency', value: string) =>
  `/search?q=${encodeURIComponent(`_${keyword}: "${value.replaceAll('"', '')}"`)}`;
