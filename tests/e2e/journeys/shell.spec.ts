import { expect, type Page } from '@playwright/test';
import { hasLocalStack, WEB_URL } from '../support/stack.js';
import { test } from '../support/test.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');

/** The courses page, open to everyone, in Swedish (the longer words), with a module in maintenance and unread notifications. */
async function open(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.route('**/api/config/client.json', (r) => r.fulfill({ json: { modules: { exams: { maintenance: true }, tutor: { maintenance: true } } } }));
  await page.route('**/api/notifications/v1/inbox/unread-count', (r) => r.fulfill({ json: { unread: 128 } }));
  await page.goto(`${WEB_URL}/sv/courses`);
  await expect(page.locator('.qm-consent')).toBeVisible();
  await expect(page.locator('.qm-app-nav .qm-count').first()).toBeAttached();
}

const nav = (page: Page) => page.getByRole('navigation', { name: 'Huvudmeny' });
const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox()) ?? { x: NaN, y: NaN, width: NaN, height: NaN };

test('phone: five tabs fit at 320 px, and More opens the rest by keyboard', async ({ page }) => {
  await open(page, 320, 640);
  const banner = await box(page, '.qm-consent');
  expect(banner.y + banner.height).toBeLessThanOrEqual((await box(page, '.qm-app-nav')).y);
  await page.getByRole('button', { name: 'Endast nödvändiga' }).click();
  const more = nav(page).getByRole('button', { name: 'Mer olästa: 128' });
  const tabs = [...(await nav(page).getByRole('link').all()), more];
  expect(tabs).toHaveLength(5);
  for (const tab of tabs) await expect(tab).toBeInViewport({ ratio: 1 });
  expect((await box(page, '.qm-app-nav')).height).toBeLessThan(64);

  await more.press('Enter');
  const account = nav(page).getByRole('link', { name: 'Konto' });
  await expect(account).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Tab');
  await expect(nav(page).getByRole('link', { name: 'Planering' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(account).toBeHidden();
  await expect(more).toBeFocused();

  // Tab past the last entry: the panel does not stay over what has the focus.
  await more.press('Enter');
  await account.focus();
  await page.keyboard.press('Tab');
  await expect(account).toBeHidden();
  expect(await page.evaluate(() => document.activeElement?.closest('.qm-app-nav') === null && document.activeElement !== document.body)).toBe(true);
});

test('wide: the sidebar scrolls, lines up with the page and covers neither the footer nor the consent banner', async ({ page }) => {
  await open(page, 1920, 480);
  const sidebar = await box(page, '.qm-app-nav');
  expect(sidebar.x).toBeCloseTo((await box(page, '.qm-brand')).x, 0);
  for (const beside of ['.qm-consent', '.qm-site-footer nav a']) expect((await box(page, beside)).x).toBeGreaterThanOrEqual(sidebar.x + sidebar.width);
  for (const icon of await nav(page).locator('a svg').all()) expect((await icon.boundingBox())?.width).toBe(24);
  await expect(nav(page).getByRole('link')).toHaveCount(8);
  await nav(page).getByRole('link', { name: 'Konto' }).focus();
  await expect(nav(page).getByRole('link', { name: 'Konto' })).toBeInViewport({ ratio: 1 });
});

test('forced colours: the current entry has its own background, as a tab and in the sidebar', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  for (const width of [390, 1280]) {
    await open(page, width, 800);
    const background = (name: string) => nav(page).getByRole('link', { name }).evaluate((e) => getComputedStyle(e).backgroundColor);
    const [current, other, highlight] = [await background('Kurser'), await background('Översikt'), await page.evaluate(() => {
      const e = document.body.appendChild(document.createElement('i'));
      e.style.cssText = 'forced-color-adjust: none; background: Highlight';
      return getComputedStyle(e).backgroundColor;
    })];
    expect(current).toBe(highlight);
    expect(other).not.toBe(highlight);
  }
});
