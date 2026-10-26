import { NextIntlClientProvider } from 'next-intl';
import type { Metadata, Viewport } from 'next';
import { getLocale } from 'next-intl/server';
import type { ReactNode } from 'react';
import { Providers } from '../components/providers';
import { DEFAULT_THEME_COLOR, accentColor, accentCss } from '../lib/accent';
import './globals.css';

export const metadata: Metadata = {
  title: 'Kitchen table',
  icons: { icon: '/icons/icon-192.png', apple: '/icons/icon-192.png' },
};
export const generateViewport = (): Viewport => ({
  themeColor: accentColor() ?? DEFAULT_THEME_COLOR,
});

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  const accent = accentCss();
  return (
    <html lang={locale} suppressHydrationWarning>
      <head>{accent && <style dangerouslySetInnerHTML={{ __html: accent }} />}</head>
      <body>
        <NextIntlClientProvider>
          <Providers>{children}</Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
