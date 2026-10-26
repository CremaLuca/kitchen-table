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

export const CURRENCY_SEEDS: readonly CurrencySeed[] = [
  c('EUR', 2, 'Euro', 'Euro'),
  c('USD', 2, 'US Dollar', 'Dollaro statunitense'),
  c('GBP', 2, 'Pound Sterling', 'Sterlina britannica'),
  c('CHF', 2, 'Swiss Franc', 'Franco svizzero'),
  c('JPY', 0, 'Japanese Yen', 'Yen giapponese'),
  c('CNY', 2, 'Chinese Yuan', 'Yuan cinese'),
  c('CAD', 2, 'Canadian Dollar', 'Dollaro canadese'),
  c('AUD', 2, 'Australian Dollar', 'Dollaro australiano'),
  c('NZD', 2, 'New Zealand Dollar', 'Dollaro neozelandese'),
  c('SEK', 2, 'Swedish Krona', 'Corona svedese'),
  c('NOK', 2, 'Norwegian Krone', 'Corona norvegese'),
  c('DKK', 2, 'Danish Krone', 'Corona danese'),
  c('PLN', 2, 'Polish Zloty', 'Zloty polacco'),
  c('CZK', 2, 'Czech Koruna', 'Corona ceca'),
  c('HUF', 2, 'Hungarian Forint', 'Fiorino ungherese'),
  c('RON', 2, 'Romanian Leu', 'Leu rumeno'),
  c('BGN', 2, 'Bulgarian Lev', 'Lev bulgaro'),
  c('TRY', 2, 'Turkish Lira', 'Lira turca'),
  c('RUB', 2, 'Russian Ruble', 'Rublo russo'),
  c('INR', 2, 'Indian Rupee', 'Rupia indiana'),
  c('KRW', 0, 'South Korean Won', 'Won sudcoreano'),
  c('SGD', 2, 'Singapore Dollar', 'Dollaro di Singapore'),
  c('HKD', 2, 'Hong Kong Dollar', 'Dollaro di Hong Kong'),
  c('MXN', 2, 'Mexican Peso', 'Peso messicano'),
  c('BRL', 2, 'Brazilian Real', 'Real brasiliano'),
  c('ARS', 2, 'Argentine Peso', 'Peso argentino'),
  c('CLP', 0, 'Chilean Peso', 'Peso cileno'),
  c('ZAR', 2, 'South African Rand', 'Rand sudafricano'),
  c('AED', 2, 'UAE Dirham', 'Dirham degli Emirati'),
  c('ILS', 2, 'Israeli Shekel', 'Siclo israeliano'),
  c('KWD', 3, 'Kuwaiti Dinar', 'Dinaro kuwaitiano'),
  c('BHD', 3, 'Bahraini Dinar', 'Dinaro del Bahrein'),
  c('ISK', 0, 'Icelandic Krona', 'Corona islandese'),
  c('UAH', 2, 'Ukrainian Hryvnia', 'Grivnia ucraina'),
  c('THB', 2, 'Thai Baht', 'Baht thailandese'),
];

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
