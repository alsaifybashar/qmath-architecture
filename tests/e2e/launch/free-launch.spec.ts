import { test, type Page } from '@playwright/test';
import { COURSE, LESSON, see, signUp } from '../journeys/journey.js';
import { hasLocalStack, localStack, WEB_URL, webIsUp, type Stack } from '../support/stack.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev (docs/operations/local-dev.md)');

// The free launch: client.json flags the tutor and billing off. Served from the browser route, so nothing hosted changes.
const CLIENT_JSON = JSON.stringify({ modules: { tutor: { enabled: false }, billing: { enabled: false } } });
const noUpsell = (page: Page) => [
  page.locator('a[href*="/tutor"]'),
  page.locator('a[href*="/pricing"]'),
  page.locator('a[href*="/billing"]'),
  page.getByRole('button', { name: 'Upgrade' }),
  page.getByText('Premium', { exact: true }),
];

let stack: Stack;
let page: Page;

test.describe('free launch: tutor and billing flagged off', () => {
  test.describe.configure({ mode: 'serial' });
  test.beforeAll(async ({ browser }) => {
    test.skip(!(await webIsUp()), 'needs pnpm dev: the student app does not answer on 127.0.0.1:3000');
    stack = localStack();
    page = await browser.newPage({ baseURL: WEB_URL });
    await page.route('**/api/config/client.json', (route) => route.fulfill({ contentType: 'application/json', body: CLIENT_JSON }));
    await signUp(page, stack);
  });
  test.afterAll(async () => {
    await page?.close();
    await stack?.end();
  });

  /** Loads `path` and waits for the shell to apply client.json, which it fetches after hydration. */
  async function open(path: string): Promise<void> {
    const config = page.waitForResponse((res) => res.url().endsWith('/api/config/client.json'));
    await page.goto(path);
    await config;
  }

  test('the navigation has no tutor entry', async () => {
    await open('/en/dashboard');
    await see(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Courses' })).toBeVisible();
    for (const locator of noUpsell(page)) await see(locator).toHaveCount(0);
  });

  test('a lesson offers no tutor and no upgrade', async () => {
    await open(`/en/courses/${COURSE}/lessons/${LESSON}`);
    await see(page.getByRole('heading', { level: 1, name: 'Limits' })).toBeVisible();
    for (const locator of noUpsell(page)) await see(locator).toHaveCount(0);
  });

  test('the course list and the exams show no Premium badge', async () => {
    for (const path of ['/en/courses', `/en/courses/${COURSE}`, '/en/exams']) {
      await open(path);
      for (const locator of noUpsell(page)) await see(locator).toHaveCount(0);
    }
  });

  test('the pricing page and the tutor page show the unavailable state, not plans or a tutor', async () => {
    await open('/en/pricing');
    await see(page.getByRole('heading', { name: 'Temporarily unavailable' })).toBeVisible();
    for (const locator of noUpsell(page)) await see(locator).toHaveCount(0);
    await open(`/en/tutor?contextType=lesson&contextId=${LESSON}&lessonVersion=1`);
    await see(page.getByRole('heading', { name: 'Temporarily unavailable' })).toBeVisible();
    await see(page.getByLabel('Your question')).toHaveCount(0);
  });
});
