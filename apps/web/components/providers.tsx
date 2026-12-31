'use client';

import { QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'next-themes';
import { useState, type ReactNode } from 'react';
import { PreferredCurrencyContext } from '../lib/preferred-currency';
import { makeQueryClient } from '../lib/query-client';
import { Toaster } from './toaster';

export function Providers({
  children,
  preferredCurrency,
}: {
  children: ReactNode;
  preferredCurrency: string;
}) {
  const [client] = useState(makeQueryClient);
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
      <QueryClientProvider client={client}>
        <PreferredCurrencyContext value={preferredCurrency}>
          {children}
          <Toaster />
        </PreferredCurrencyContext>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
