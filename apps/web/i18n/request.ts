import { cookies } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { appName } from '../lib/instance';
import { defaultLocale, isLocale, LOCALE_COOKIE } from '../lib/locale';

export default getRequestConfig(async () => {
  const fromCookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(fromCookie) ? fromCookie : defaultLocale();
  const messages = (await import(`../messages/${locale}.json`)).default;
  return {
    locale,
    messages: { ...messages, common: { ...messages.common, appName: appName() } },
  };
});
