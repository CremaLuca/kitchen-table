import { useTranslations } from 'next-intl';

export default function CalendarPage() {
  const t = useTranslations('nav');
  return <h1 className="text-xl font-semibold">{t('calendar')}</h1>;
}
