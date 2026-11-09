'use client';

import { useTranslations } from 'next-intl';
import {
  ExportSection,
  ImportSection,
  PasswordSection,
  SessionSection,
} from '../../../components/settings/account';
import { ApiKeysSection } from '../../../components/settings/api-keys';
import { AppearanceSection } from '../../../components/settings/appearance';
import { CategoriesSection } from '../../../components/settings/categories';
import { CurrenciesSection } from '../../../components/settings/currencies';
import { NotificationsSection } from '../../../components/settings/notifications';
import { ProfileSection } from '../../../components/settings/profile';
import { SharingSection } from '../../../components/settings/sharing';

export default function SettingsPage() {
  const t = useTranslations('settings');
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <ProfileSection />
      <AppearanceSection />
      <PasswordSection />
      <CategoriesSection />
      <CurrenciesSection />
      <SharingSection />
      <NotificationsSection />
      <ApiKeysSection />
      <ExportSection />
      <ImportSection />
      <SessionSection />
    </div>
  );
}
