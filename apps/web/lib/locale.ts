export const LOCALES = ['en', 'it'] as const;
export type Locale = (typeof LOCALES)[number];

export const LOCALE_COOKIE = 'locale';

export const isLocale = (v: unknown): v is Locale => LOCALES.includes(v as Locale);

/** Public pages (login, invite) use the instance default. */
export const defaultLocale = (): Locale => {
  const v = process.env.DEFAULT_LANGUAGE;
  return isLocale(v) ? v : 'en';
};
