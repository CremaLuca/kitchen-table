'use client';

import { createContext, useContext } from 'react';

export const PreferredCurrencyContext = createContext('EUR');
export const usePreferredCurrency = () => useContext(PreferredCurrencyContext);
