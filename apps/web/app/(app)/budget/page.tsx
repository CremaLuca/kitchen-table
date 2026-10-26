import { useTranslations } from 'next-intl';

export default function BudgetPage() {
  const t = useTranslations('nav');
  return <h1 className="text-xl font-semibold">{t('budget')}</h1>;
}
