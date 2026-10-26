'use client';

import { useTranslations } from 'next-intl';
import { useTheme } from 'next-themes';
import { Field } from '../ui/field';
import { Select } from '../ui/input';
import { Section } from './profile';

const THEMES = ['light', 'dark', 'system'] as const;
const LABELS = { light: 'themeLight', dark: 'themeDark', system: 'themeSystem' } as const;

// Device-local (localStorage), so not part of the synced settings.
export function AppearanceSection() {
  const t = useTranslations('settings');
  const { theme, setTheme } = useTheme();
  return (
    <Section title={t('appearance')}>
      <Field label={t('themeLabel')}>
        <Select value={theme ?? 'system'} onChange={(e) => setTheme(e.target.value)}>
          {THEMES.map((v) => (
            <option key={v} value={v}>
              {t(LABELS[v])}
            </option>
          ))}
        </Select>
      </Field>
    </Section>
  );
}
