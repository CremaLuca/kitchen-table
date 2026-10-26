'use client';

import { useTranslations } from 'next-intl';
import { useTheme } from 'next-themes';
import { useEffect, useState, type FormEvent } from 'react';
import { useErrorText } from '../../lib/hooks';
import { useSettings } from '../../lib/queries';
import { Button } from '../ui/button';
import { ErrorText, Field } from '../ui/field';
import { Select } from '../ui/input';
import { DisplayFields, Section, useSaveSettings, type Display } from './profile';

const THEMES = ['light', 'dark', 'system'] as const;
const LABELS = { light: 'themeLight', dark: 'themeDark', system: 'themeSystem' } as const;

export function AppearanceSection() {
  const t = useTranslations('settings');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const { theme, setTheme } = useTheme();
  const { data } = useSettings();
  const [draft, setDraft] = useState<Display | null>(null);
  const save = useSaveSettings();

  useEffect(() => {
    if (data && !draft) {
      setDraft({
        firstWeekday: data.firstWeekday,
        earningColor: data.earningColor,
        expenseColor: data.expenseColor,
      });
    }
  }, [data, draft]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (draft) save.mutate(draft);
  };

  return (
    <Section title={t('appearance')}>
      {/* Device-local (localStorage), applied immediately and not part of the synced settings. */}
      <Field label={t('themeLabel')}>
        <Select value={theme ?? 'system'} onChange={(e) => setTheme(e.target.value)}>
          {THEMES.map((v) => (
            <option key={v} value={v}>
              {t(LABELS[v])}
            </option>
          ))}
        </Select>
      </Field>
      {draft && data && (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <DisplayFields draft={draft} language={data.language} onChange={setDraft} />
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
      )}
    </Section>
  );
}
