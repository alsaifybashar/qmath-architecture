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
  await expect(nav(page).getByRole('link', { name: 'Ön' })).toBeFocused();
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

test('wide: the rail scrolls and covers neither the footer nor the consent banner', async ({ page }) => {
  await open(page, 1920, 480);
  const sidebar = await box(page, '.qm-app-nav');
  for (const beside of ['.qm-consent', '.qm-site-footer nav a']) expect((await box(page, beside)).x).toBeGreaterThanOrEqual(sidebar.x + sidebar.width);
  for (const icon of await nav(page).locator('a svg').all()) expect((await icon.boundingBox())?.width).toBe(24);
  await expect(nav(page).getByRole('link')).toHaveCount(9);
  await nav(page).getByRole('link', { name: 'Konto' }).focus();
  await expect(nav(page).getByRole('link', { name: 'Konto' })).toBeInViewport({ ratio: 1 });
});

/** Left and right edge of the header's logo, its language links and the content, and what is left of the screen on both sides of the content. */
const edges = (page: Page) =>
  page.evaluate(() => {
    const rect = (selector: string) => document.querySelector(selector)?.getBoundingClientRect() ?? new DOMRect(NaN, NaN);
    const [rail, content, brand, end] = [rect('.qm-app-nav'), rect('#qm-content'), rect('.qm-brand'), rect('.qm-site-header > nav:not(.qm-site-links)')];
    const { clientWidth, scrollWidth } = document.documentElement;
    return { rail: rail.left, logo: brand.left, sideways: scrollWidth - clientWidth, before: content.left - rail.right, after: clientWidth - content.right, width: content.width, header: end.right - content.right };
  });

// `/account` sends a visitor without a session to the sign-in page. It has the same layout.
const SIGNED_IN = ['dashboard', 'courses', 'courses/none', 'courses/none/lessons/none', 'library', 'exams', 'island', 'island/progress', 'planner', 'tutor', 'inbox', 'notes', 'mistakes', 'practice/review', 'billing'];

for (const width of [960, 1440, 1920]) {
  test(`wide: at ${width} px the rail is at the left edge and every page has the same edges`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let first: Awaited<ReturnType<typeof edges>> | undefined;
    for (const path of SIGNED_IN) {
      await page.goto(`${WEB_URL}/sv/${path}`);
      await expect(nav(page), path).toBeVisible();
      const at = await edges(page);
      expect(at, path).toMatchObject({ rail: 0, sideways: 0 });
      expect(at.before, path).toBeCloseTo(at.after, 0);
      expect(at.header, path).toBeCloseTo(0, 0);
      first ??= at;
      expect(at, path).toEqual(first);
    }
    // Public pages keep their own column of 90rem.
    await page.goto(`${WEB_URL}/sv/privacy`);
    await expect(nav(page)).toHaveCount(0);
    expect((await box(page, '.qm-main')).width).toBe(Math.min(width, 1440));
    expect((await box(page, '.qm-site-header')).width).toBe(Math.min(width, 1440));
  });
}

test('wide: the open menu lies over the page and beside the consent banner', async ({ page }) => {
  for (const [width, height] of [[960, 800], [1280, 720], [1440, 900]] as const) {
    await open(page, width, height);
    const before = await edges(page);
    const clear = async () => {
      await expect.poll(async () => (await box(page, '.qm-app-nav')).width).toBe(224);
      const banner = await box(page, '.qm-consent');
      expect(banner.x).toBeGreaterThanOrEqual(224);
      expect(banner.x + banner.width).toBeLessThanOrEqual(width);
      expect((await edges(page)).width).toBe(before.width);
      await expect(nav(page).getByRole('link', { name: 'Konto' })).toBeInViewport({ ratio: 1 });
    };
    await nav(page).getByRole('link', { name: 'Kurser' }).hover();
    await clear();
    await page.mouse.move(width - 1, 1);
    await expect.poll(async () => (await box(page, '.qm-app-nav')).width).toBe(76);
    await page.keyboard.press('Tab');
    await nav(page).getByRole('link', { name: 'Konto' }).focus();
    await clear();
  }
});

test('the sidebar takes the place of the tabs at 960 px, and the footer links are small with room between them', async ({ page }) => {
  await open(page, 959, 800);
  const tabs = await box(page, '.qm-app-nav');
  expect([tabs.x, tabs.width, tabs.y + tabs.height]).toEqual([0, 959, 800]);
  await page.setViewportSize({ width: 960, height: 800 });
  expect((await box(page, '.qm-app-nav')).width).toBe(76);
  const links = await Promise.all((await page.locator('.qm-site-footer nav a').all()).map((a) => a.boundingBox()));
  for (const [i, link] of links.entries()) {
    expect(link?.height).toBe(24);
    const next = links[i + 1];
    if (next) expect(next.x - (link?.x ?? NaN) - (link?.width ?? NaN)).toBeGreaterThanOrEqual(16);
  }
  await page.getByRole('button', { name: 'Endast nödvändiga' }).click();
  const settings = await box(page, '.qm-site-footer .qm-link-button');
  const last = await box(page, '.qm-site-footer nav a:last-child');
  expect(settings.height).toBe(24);
  expect(settings.y - last.y - last.height).toBeGreaterThanOrEqual(8);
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
