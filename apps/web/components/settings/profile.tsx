'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { api, unwrap } from '../../lib/api';
import { useErrorText } from '../../lib/hooks';
import { lowContrastThemes } from '../../lib/contrast';
import { keys, useSettings } from '../../lib/queries';
import type { Settings } from '../../lib/types';
import { Button } from '../ui/button';
import { ErrorText, Field } from '../ui/field';
import { Input, Select } from '../ui/input';

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3 rounded-lg border border-border p-4">
      <h2 className="font-semibold">{title}</h2>
      {children}
    </section>
  );
}

const VIEWS = ['calendar', 'budget', 'statistics', 'accounts'] as const;
const WEEKDAYS = [1, 6, 0] as const;
type Draft = Omit<Settings, 'updatedAt'>;
type General = Pick<Draft, 'language' | 'timezone' | 'defaultView'>;
export type Display = Pick<Draft, 'firstWeekday' | 'earningColor' | 'expenseColor'>;

export const NOTIFICATION_KINDS = [
  'notifySharedTransaction',
  'notifyGroupInvite',
  'notifyBudgetExceeded',
  'notifyRecurringReminder',
  'notifyImportSummary',
] as const;
export type NotificationKinds = Pick<Draft, (typeof NOTIFICATION_KINDS)[number]>;

/** One checkbox per notification kind that may be pushed. */
export function NotificationKindFields({
  draft,
  onChange,
  disabled,
}: {
  draft: NotificationKinds;
  onChange: (next: NotificationKinds) => void;
  disabled?: boolean;
}) {
  const t = useTranslations('notifications');
  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="text-sm font-medium text-muted-foreground">{t('kindsTitle')}</legend>
      {NOTIFICATION_KINDS.map((kind) => (
        <label key={kind} className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={draft[kind]}
            onChange={(e) => onChange({ ...draft, [kind]: e.target.checked })}
          />
          {t(`kinds.${kind}`)}
        </label>
      ))}
      <p className="text-xs text-muted-foreground">{t('kindsHint')}</p>
    </fieldset>
  );
}

function ContrastWarning({ color }: { color: string }) {
  const t = useTranslations('settings');
  const themes = lowContrastThemes(color);
  if (themes.length === 0) return null;
  return (
    <p role="note" className="text-xs text-amber-600 dark:text-amber-400">
      {t('lowContrast', { themes: themes.map((x) => t(`theme.${x}`)).join(', ') })}
    </p>
  );
}

function GeneralFields({ draft, onChange }: { draft: General; onChange: (next: General) => void }) {
  const t = useTranslations('settings');
  const tn = useTranslations('nav');
  const tz = useId();
  const zones =
    typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  const set = <K extends keyof General>(key: K, value: General[K]) =>
    onChange({ ...draft, [key]: value });

  return (
    <>
      <Field label={t('language')}>
        <Select
          value={draft.language}
          onChange={(e) => set('language', e.target.value as General['language'])}
        >
          <option value="en">English</option>
          <option value="it">Italiano</option>
        </Select>
      </Field>
      <Field label={t('timezone')}>
        <Input list={tz} value={draft.timezone} onChange={(e) => set('timezone', e.target.value)} />
        <datalist id={tz}>
          {zones.map((z) => (
            <option key={z} value={z} />
          ))}
        </datalist>
      </Field>
      <Field label={t('defaultView')}>
        <Select
          value={draft.defaultView}
          onChange={(e) => set('defaultView', e.target.value as General['defaultView'])}
        >
          {VIEWS.map((v) => (
            <option key={v} value={v}>
              {tn(v)}
            </option>
          ))}
        </Select>
      </Field>
    </>
  );
}

/** First weekday and earning/expense colors. `language` only localizes the weekday names. */
export function DisplayFields({
  draft,
  language,
  onChange,
}: {
  draft: Display;
  language: string;
  onChange: (next: Display) => void;
}) {
  const t = useTranslations('settings');
  const set = <K extends keyof Display>(key: K, value: Display[K]) =>
    onChange({ ...draft, [key]: value });

  return (
    <>
      <Field label={t('firstWeekday')}>
        <Select
          value={draft.firstWeekday}
          onChange={(e) => set('firstWeekday', Number(e.target.value))}
        >
          {(WEEKDAYS.some((d) => d === draft.firstWeekday)
            ? WEEKDAYS
            : [draft.firstWeekday, ...WEEKDAYS]
          ).map((d) => (
            <option key={d} value={d}>
              {new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' }).format(
                new Date(Date.UTC(2023, 0, 1 + d)),
              )}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('earningColor')}>
          <Input
            type="color"
            value={draft.earningColor}
            onChange={(e) => set('earningColor', e.target.value)}
            className="p-1"
          />
          <ContrastWarning color={draft.earningColor} />
        </Field>
        <Field label={t('expenseColor')}>
          <Input
            type="color"
            value={draft.expenseColor}
            onChange={(e) => set('expenseColor', e.target.value)}
            className="p-1"
          />
          <ContrastWarning color={draft.expenseColor} />
        </Field>
      </div>
    </>
  );
}

/** Every settings field; used by the admin "defaults for new users" form. */
export function SettingsFields({
  draft,
  onChange,
}: {
  draft: Draft;
  onChange: (next: Draft) => void;
}) {
  return (
    <>
      <GeneralFields draft={draft} onChange={(next) => onChange({ ...draft, ...next })} />
      <DisplayFields
        draft={draft}
        language={draft.language}
        onChange={(next) => onChange({ ...draft, ...next })}
      />
      <NotificationKindFields draft={draft} onChange={(next) => onChange({ ...draft, ...next })} />
    </>
  );
}

/** Saves a slice of the settings on top of the latest cached copy, so sections never overwrite each other. */
export function useSaveSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<Draft>) => {
      const current = client.getQueryData<Settings>(keys.settings);
      if (!current) throw new Error('settings not loaded');
      const { updatedAt: _ignored, ...rest } = current;
      return unwrap(api.PUT('/api/v1/settings', { body: { ...rest, ...patch } }));
    },
    onSuccess: (saved) => client.setQueryData(keys.settings, saved),
  });
}

export function ProfileSection() {
  const t = useTranslations('settings');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const { data } = useSettings();
  const [draft, setDraft] = useState<General | null>(null);
  const save = useSaveSettings();

  useEffect(() => {
    if (data && !draft) {
      setDraft({ language: data.language, timezone: data.timezone, defaultView: data.defaultView });
    }
  }, [data, draft]);

  if (!draft) return null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(draft);
  };

  return (
    <Section title={t('profile')}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <GeneralFields draft={draft} onChange={setDraft} />
        <ErrorText message={errorText(save.error)} />
        {save.isSuccess && (
          <p role="status" className="text-sm text-muted-foreground">
            {t('saved')}
          </p>
        )}
        <Button type="submit" disabled={save.isPending} className="self-end">
          {tc('save')}
        </Button>
      </form>
    </Section>
  );
}
