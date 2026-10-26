import { useTranslations } from 'next-intl';

export default function AccountsPage() {
  const t = useTranslations('nav');
  return <h1 className="text-xl font-semibold">{t('accounts')}</h1>;
}
