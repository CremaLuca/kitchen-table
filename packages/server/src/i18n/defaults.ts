import type { Language } from '../config';

type Names = Record<Language, string>;

export interface CurrencySeed {
  code: string;
  precision: number;
  name: Names;
}

const c = (code: string, precision: number, en: string, it: string): CurrencySeed => ({
  code,
  precision,
  name: { en, it },
});

const NAMED_CURRENCIES: readonly CurrencySeed[] = [
  c('EUR', 2, 'Euro', 'Euro'),
  c('USD', 2, 'US Dollar', 'Dollaro statunitense'),
];

/** Name and precision of an ISO 4217 currency; the hand-written names win over the ICU ones. */
export function currencySeed(code: string): CurrencySeed {
  const named = NAMED_CURRENCIES.find((s) => s.code === code);
  if (named) return named;
  const precision = new Intl.NumberFormat('en', {
    style: 'currency',
    currency: code,
  }).resolvedOptions().maximumFractionDigits!;
  const name = (language: Language) =>
    new Intl.DisplayNames(language, { type: 'currency' }).of(code)!;
  return c(code, precision, name('en'), name('it'));
}

export interface CategorySeed {
  key: string;
  name: Names;
  children?: { key: string; name: Names }[];
}

const n = (en: string, it: string): Names => ({ en, it });

export const EXPENSE_CATEGORY_SEEDS: readonly CategorySeed[] = [
  {
    key: 'food',
    name: n('Food & drinks', 'Cibo e bevande'),
    children: [
      { key: 'groceries', name: n('Groceries', 'Spesa') },
      { key: 'restaurants', name: n('Restaurants', 'Ristoranti') },
    ],
  },
  {
    key: 'housing',
    name: n('Housing', 'Casa'),
    children: [
      { key: 'rent', name: n('Rent', 'Affitto') },
      { key: 'utilities', name: n('Utilities', 'Utenze') },
    ],
  },
  {
    key: 'transport',
    name: n('Transport', 'Trasporti'),
    children: [
      { key: 'fuel', name: n('Fuel', 'Carburante') },
      { key: 'public-transport', name: n('Public transport', 'Mezzi pubblici') },
    ],
  },
  { key: 'health', name: n('Health', 'Salute') },
  { key: 'leisure', name: n('Leisure', 'Tempo libero') },
  { key: 'shopping', name: n('Shopping', 'Acquisti') },
  { key: 'education', name: n('Education', 'Istruzione') },
  { key: 'other-expense', name: n('Other', 'Altro') },
];

export const EARNING_CATEGORY_SEEDS: readonly CategorySeed[] = [
  { key: 'salary', name: n('Salary', 'Stipendio') },
  { key: 'gifts', name: n('Gifts', 'Regali') },
  { key: 'interest', name: n('Interest', 'Interessi') },
  { key: 'other-earning', name: n('Other', 'Altro') },
];

/** Transfer costs are categorized here; owners cannot edit or delete it. */
export const FEES_CATEGORY_NAME: Names = n('Fees', 'Commissioni');
export const FEES_SYSTEM_KEY = 'fees';
