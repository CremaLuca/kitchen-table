import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { ADMIN } from './env';

// Flows build on each other and share one database, so they run in order.
test.describe.configure({ mode: 'serial' });

// Better Auth throttles sign-in (3 per 10 s), so only the first test logs in; the rest reuse its cookies.
const SESSION = 'e2e/.auth/admin.json';

async function login(page: Page, username = ADMIN.username, password = ADMIN.password) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/calendar/);
}

async function open(page: Page) {
  const { cookies } = JSON.parse(readFileSync(SESSION, 'utf8')) as {
    cookies: Parameters<BrowserContext['addCookies']>[0];
  };
  await page.context().addCookies(cookies);
  await page.goto('/');
  await expect(page).toHaveURL(/\/calendar/);
}

const goTo = (page: Page, tab: string) =>
  page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: tab })
    .click();

const sheet = (page: Page, title: string) => page.getByRole('dialog', { name: title });
const field = (scope: ReturnType<typeof sheet>, label: string) =>
  scope.getByLabel(label, { exact: true });
// A label wrapping a <select> also contains its option texts, so match on the prefix.
const select = (scope: ReturnType<typeof sheet>, label: string) =>
  scope.getByLabel(new RegExp(`^${label}`));

async function addAccount(page: Page, name: string, initial?: string) {
  await goTo(page, 'Accounts');
  await page.getByRole('button', { name: 'Add account' }).click();
  const dialog = sheet(page, 'New account');
  await field(dialog, 'Name').fill(name);
  await field(dialog, 'Type').selectOption('checking');
  await select(dialog, 'Default currency').selectOption('EUR');
  if (initial) await field(dialog, 'Initial balance').fill(initial);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('article', { name })).toBeVisible();
}

async function openAdd(page: Page) {
  await page.getByRole('button', { name: 'Add transaction', exact: true }).click();
  const dialog = sheet(page, 'Add transaction');
  await select(dialog, 'Account').selectOption({ label: 'Main' });
  return dialog;
}

async function save(dialog: ReturnType<typeof sheet>) {
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}

test('login rejects a wrong password and accepts the admin', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Username').fill(ADMIN.username);
  await page.getByLabel('Password').fill('wrong-password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.locator('form').getByRole('alert')).toHaveText('Wrong username or password');
  await login(page);
  mkdirSync('e2e/.auth', { recursive: true });
  await page.context().storageState({ path: SESSION });
});

test('create accounts', async ({ page }) => {
  await open(page);
  await addAccount(page, 'Main', '1000');
  await expect(page.getByRole('article', { name: 'Main' })).toContainText('1,000.00 EUR');
  await addAccount(page, 'Wallet');
});

test('custom account types are reused and grouped', async ({ page }) => {
  await open(page);
  await goTo(page, 'Accounts');
  await page.getByRole('button', { name: 'Add account' }).click();
  let dialog = sheet(page, 'New account');
  await field(dialog, 'Name').fill('Coins');
  await field(dialog, 'Type').selectOption({ label: 'Other…' });
  await field(dialog, 'New type').fill('Crypto');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('region', { name: 'Crypto' })).toContainText('Coins');

  await page.getByRole('button', { name: 'Add account' }).click();
  dialog = sheet(page, 'New account');
  await field(dialog, 'Name').fill('Tokens');
  await field(dialog, 'Type').selectOption('Crypto');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('region', { name: 'Crypto' })).toContainText('Tokens');

  // Remove them so later flows see only Main and Wallet.
  for (const name of ['Coins', 'Tokens']) {
    await page
      .getByRole('article', { name })
      .getByRole('button', { name: 'Account settings' })
      .click();
    dialog = sheet(page, 'Edit account');
    await dialog.getByRole('button', { name: 'Delete' }).click();
    await dialog.getByRole('button', { name: 'Confirm delete' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('article', { name })).toBeHidden();
  }
});

test('N opens the add transaction sheet and the button shows a hint', async ({ page }) => {
  await open(page);
  await page.keyboard.press('n');
  const dialog = sheet(page, 'Add transaction');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: 'Add transaction', exact: true }).hover();
  await expect(page.locator('[data-radix-popper-content-wrapper]')).toContainText('N', {
    timeout: 3000,
  });
});

test('add expense, earning, transfer and conversion', async ({ page }) => {
  await open(page);

  let dialog = await openAdd(page);
  await field(dialog, 'Amount').fill('25.50');
  await select(dialog, 'Category').selectOption({ label: 'Food & drinks › Groceries' });
  await field(dialog, 'Name').fill('Weekly shop');
  await save(dialog);

  dialog = await openAdd(page);
  await dialog.getByRole('tab', { name: 'Earning' }).click();
  await field(dialog, 'Amount').fill('100');
  await field(dialog, 'Name').fill('Salary');
  await save(dialog);

  dialog = await openAdd(page);
  await dialog.getByRole('tab', { name: 'Transfer' }).click();
  await select(dialog, 'To account').selectOption({ label: 'Wallet' });
  await field(dialog, 'Amount').fill('50');
  await dialog.getByRole('button', { name: 'Fee' }).click();
  await field(dialog, 'Fee').fill('1');
  await save(dialog);

  dialog = await openAdd(page);
  await dialog.getByRole('tab', { name: 'Conversion' }).click();
  await field(dialog, 'Amount').fill('100');
  await select(dialog, 'Destination currency').selectOption('USD');
  await field(dialog, 'Rate').fill('1.1');
  await expect(field(dialog, 'Destination amount')).toHaveValue('110.00');
  await save(dialog);
});

test('calendar shows the totals and the day list', async ({ page }) => {
  await open(page);
  const totals = page.getByRole('group', { name: 'Monthly totals' });
  await expect(totals).toContainText('100.00 EUR'); // earnings
  await expect(totals).toContainText('26.50 EUR'); // expense 25.50 + fee 1.00
  await expect(totals).toContainText('73.50 EUR'); // net

  await page.locator('[aria-current="date"]').click();
  const day = page.getByRole('dialog').first();
  await expect(day.getByText('Weekly shop')).toBeVisible();
  await expect(day.getByText('Salary')).toBeVisible();

  // Edit from the day list, delete, and come back to the list.
  await day.getByText('Salary').click();
  const edit = sheet(page, 'Edit transaction');
  await field(edit, 'Amount').fill('120');
  await save(edit);
  await expect(day.getByText('120.00 EUR')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(totals).toContainText('120.00 EUR');
});

test('budget status', async ({ page }) => {
  await open(page);
  await goTo(page, 'Budget');
  await page.getByRole('button', { name: 'Create budget' }).click();
  const dialog = sheet(page, 'Budget');
  await dialog.getByLabel('Amount').fill('500');
  await dialog.getByRole('button', { name: 'Add limit' }).click();
  await dialog.getByLabel('Category').nth(1).selectOption({ label: 'Food & drinks' });
  await dialog.getByLabel('Amount').nth(1).fill('100');
  await save(dialog);

  const food = page.getByRole('progressbar', { name: 'Food & drinks' });
  await expect(page.getByText('25.50 EUR / 100.00 EUR')).toBeVisible();
  await expect(page.getByText('26.50 EUR / 500.00 EUR')).toBeVisible();
  await expect(food).toBeVisible();
  await expect(food.locator('[data-status="green"]')).toBeVisible();
});

test('statistics by category', async ({ page }) => {
  await open(page);
  await goTo(page, 'Statistics');
  const expenses = page.getByRole('region', { name: 'Expenses' });
  await expect(expenses.getByText('Food & drinks')).toBeVisible();
  await expect(expenses.getByText('Fees')).toBeVisible();
  const earnings = page.getByRole('region', { name: 'Earnings' });
  await expect(earnings.getByText('Uncategorized')).toBeVisible();
});

test('accounts: balances, net worth and balance adjustment', async ({ page }) => {
  await open(page);
  await goTo(page, 'Accounts');
  const worth = page.getByRole('region', { name: 'Net worth' });
  await expect(worth).toContainText('993.50 EUR');
  await expect(worth).toContainText('110.00 USD');

  await page
    .getByRole('article', { name: 'Main' })
    .getByRole('button', { name: 'Adjust balance' })
    .click();
  const dialog = sheet(page, 'Add transaction');
  await select(dialog, 'Adjust by').selectOption('target');
  await field(dialog, 'Target balance').fill('1000');
  await save(dialog);
  await expect(worth).toContainText('1,050.00 EUR');
});

test('search with keywords', async ({ page }) => {
  await open(page);
  const search = page.getByRole('combobox', { name: 'Search' });
  await search.focus();
  await expect(page.getByRole('option', { name: '_amount:' })).toBeVisible();
  await page.getByRole('option', { name: '_name:' }).click();
  await page.keyboard.type('Weekly');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/search\?q=_name%3AWeekly/);
  await expect(page.getByText('Weekly shop')).toBeVisible();
  await expect(page.getByText('Salary')).toHaveCount(0);
});

test('invite link: admin creates it, a new user joins', async ({ page, browser }) => {
  await open(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Administration' }).click();
  await page.getByRole('button', { name: 'Create invite' }).click();
  const link = await page.locator('code').first().innerText();
  expect(link).toContain('/invite/');

  const guest = await (await browser.newContext()).newPage();
  await guest.goto(link);
  await guest.getByLabel('Username').fill('guest');
  await guest.getByLabel('Password').fill('guest-password-1');
  await guest.getByRole('button', { name: 'Create account' }).click();
  await expect(guest).toHaveURL(/\/calendar/);
  // A fresh user starts with their own empty data.
  await goTo(guest, 'Accounts');
  await expect(guest.getByText('No accounts yet.')).toBeVisible();
  await guest.context().close();
});

test('repeating transaction: edit one occurrence, skip another', async ({ page }) => {
  await open(page);
  const dialog = await openAdd(page);
  await field(dialog, 'Amount').fill('9');
  await field(dialog, 'Name').fill('Gym');
  await dialog.getByRole('button', { name: /^Repeat/ }).click();
  await select(dialog, 'Repeat').selectOption('daily');
  await save(dialog);

  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const q = `_name: Gym _date: ${day(-1)}..${day(5)}`;
  await page.goto(`/search?q=${encodeURIComponent(q)}`);
  const rows = page.getByRole('listitem').filter({ hasText: 'Gym' });
  await expect(rows.nth(3)).toBeVisible();
  const total = await rows.count();

  await rows.nth(1).click();
  const edit = sheet(page, 'Edit transaction');
  await field(edit, 'Amount').fill('12');
  await edit.getByRole('button', { name: 'Save' }).click();
  await edit.getByRole('button', { name: 'Only this one' }).click();
  await expect(edit).toBeHidden();
  await expect(rows.filter({ hasText: '12.00 EUR' })).toHaveCount(1);
  await expect(rows).toHaveCount(total);

  await rows.nth(2).click();
  const del = sheet(page, 'Edit transaction');
  await del.getByRole('button', { name: 'Delete' }).click();
  await del.getByRole('button', { name: 'Skip this one' }).click();
  await expect(del).toBeHidden();
  await expect(rows).toHaveCount(total - 1);
  await expect(rows.filter({ hasText: '12.00 EUR' })).toHaveCount(1);
});

test('offline: a transaction is queued on the device and synced when back online', async ({
  page,
  context,
}) => {
  await open(page);
  await page.waitForLoadState('networkidle');
  await page.evaluate('navigator.serviceWorker.ready.then(() => true)');
  await context.setOffline(true);

  const dialog = await openAdd(page);
  await field(dialog, 'Amount').fill('3.20');
  await field(dialog, 'Name').fill('Offline coffee');
  await save(dialog);
  await expect(page.getByText(/Saved on this device/)).toBeVisible();
  await expect(page.getByText(/You are offline/)).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByText('Offline changes synced.')).toBeVisible();
  await page.goto(`/search?q=${encodeURIComponent('_name: Offline coffee')}`);
  await expect(page.getByText('Offline coffee')).toBeVisible();
});

test('import a CSV: preview, import, then the rows are searchable', async ({ page }) => {
  await open(page);
  await page.goto('/settings');
  const csv =
    'datetime,type,name,source_account,source_currency,source_amount\r\n' +
    '2026-10-20T10:00:00Z,expense,Imported lunch,main,EUR,12.50\r\n' +
    'not a date,expense,Broken row,Main,EUR,1.00\r\n';
  await page.getByLabel('CSV file').setInputFiles({
    name: 'transactions.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(page.getByText(/1 would be imported/)).toBeVisible();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Imported 1, skipped 0, failed 1.')).toBeVisible();
  await expect(page.getByText(/Row 3/)).toBeVisible();
  await page.goto(`/search?q=${encodeURIComponent('_name: Imported lunch')}`);
  await expect(page.getByText('Imported lunch')).toBeVisible();
});
