'use client';

import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { ApiError } from './api';

const KEYBOARD_MIN_SHRINK = 120;
const KEYBOARD_CLOSED_TOLERANCE = 40;

/**
 * Calls `onDismiss` once the on-screen keyboard closes while `active`. Android Back closes the
 * keyboard without blurring the field, so blur alone is not enough. No-op without a shrinking
 * `visualViewport` (desktop).
 */
export function useKeyboardDismissed(active: boolean, onDismiss: () => void) {
  const callback = useRef(onDismiss);
  useEffect(() => {
    callback.current = onDismiss;
  });
  useEffect(() => {
    const vv = window.visualViewport;
    if (!active || !vv) return;
    let baseline = vv.height;
    let lowest = vv.height;
    const onResize = () => {
      const h = vv.height;
      baseline = Math.max(baseline, h);
      lowest = Math.min(lowest, h);
      if (baseline - lowest <= KEYBOARD_MIN_SHRINK) return;
      if (baseline - h < KEYBOARD_CLOSED_TOLERANCE || h - lowest > KEYBOARD_MIN_SHRINK) {
        callback.current();
      }
    };
    vv.addEventListener('resize', onResize);
    return () => vv.removeEventListener('resize', onResize);
  }, [active]);
}

/** Server error details as ICU values; only plain strings are used. */
function stringValues(details: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (details && typeof details === 'object') {
    for (const [k, v] of Object.entries(details)) if (typeof v === 'string') out[k] = v;
  }
  return out;
}

/**
 * Text for a failed call. Known error codes are translated, other client errors show the
 * server's message, everything else gets a generic text.
 */
export function useErrorText(): (error: unknown) => string | null {
  const t = useTranslations('errors');
  return (error) => {
    if (!error) return null;
    if (error instanceof ApiError) {
      if (error.status === 409 && error.code === 'conflict') return t('conflict');
      if (t.has(`codes.${error.code}`))
        return t(`codes.${error.code}`, stringValues(error.details));
      if (error.status === 409) return t('conflict');
      if (error.status < 500) return error.message;
    }
    return t('generic');
  };
}
