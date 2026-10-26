import AxeBuilder from '@axe-core/playwright';
import { expect, request, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { E2E_URL } from './env';

// Runs once per project (mobile, dark, italian) after the desktop flows wrote the data and session.
const SESSION = 'e2e/.auth/admin.json';
const VIEWS = ['calendar', 'budget', 'statistics', 'accounts', 'settings', 'groups'] as const;

const language = () => (test.info().project.name === 'italian' ? 'it' : 'en');

async function setLanguage(value: 'en' | 'it') {
  const api = await request.newContext({ baseURL: E2E_URL, storageState: SESSION });
  const res = await api.put('/api/v1/settings', { data: { language: value } });
  expect(res.ok()).toBeTruthy();
  await api.dispose();
}

async function open(page: Page, path: string) {
  const { cookies } = JSON.parse(readFileSync(SESSION, 'utf8')) as {
    cookies: Parameters<ReturnType<Page['context']>['addCookies']>[0];
  };
  await page.context().addCookies(cookies);
  await page.goto(path);
  await expect(page.getByRole('navigation').first()).toBeVisible();
}

test.beforeAll(() => setLanguage(language()));
test.afterAll(() => setLanguage('en'));

for (const view of VIEWS) {
  test(`${view} has no accessibility violations`, async ({ page }) => {
    await open(page, `/${view}`);
    await expect(page.locator('html')).toHaveAttribute('lang', language());
    await expect(page.getByText(/^(Loading…|Caricamento…)$/)).toHaveCount(0);
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
    ).toEqual([]);
  });
}

test('the calendar fits the viewport without horizontal scroll', async ({ page }) => {
  await open(page, '/calendar');
  await expect(page.getByRole('grid')).toBeVisible();
  const overflow = await page.evaluate(() => {
    // The e2e tsconfig has no DOM lib.
    const { documentElement: root } = (
      globalThis as unknown as {
        document: { documentElement: { scrollWidth: number; clientWidth: number } };
      }
    ).document;
    return root.scrollWidth - root.clientWidth;
  });
  expect(overflow).toBeLessThanOrEqual(0);
});

test('the theme follows the system color scheme', async ({ page }) => {
  await open(page, '/accounts');
  const html = page.locator('html');
  if (test.info().project.name === 'dark') await expect(html).toHaveClass(/dark/);
  else await expect(html).not.toHaveClass(/dark/);
});
