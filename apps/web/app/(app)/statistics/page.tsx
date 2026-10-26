import { useTranslations } from 'next-intl';

export default function StatisticsPage() {
  const t = useTranslations('nav');
  return <h1 className="text-xl font-semibold">{t('statistics')}</h1>;
}
