import { expect, type BrowserContext, type Page } from '@playwright/test';
import { COURSE, COURSE_TITLE, LESSON, WIDGETS, consentEssentialOnly, examToResult, lessonWithExercise, publishExam, register, see, seeQrCode, useWidgets } from '../journeys/journey.js';
import { hasLocalStack, localStack, WEB_URL, webIsUp, type Stack } from '../support/stack.js';
import { test } from '../support/test.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');

// The free launch: client.json flags the tutor and billing off. Served from the browser route, so nothing hosted changes.
const CLIENT_JSON = JSON.stringify({ modules: { tutor: { enabled: false }, billing: { enabled: false } } });
const noUpsell = (page: Page) => [
  page.locator('a[href*="/tutor"]'),
  // The language switch links to the page itself, so on the pricing page it is no upsell.
  page.locator('a[href*="/pricing"]:not([hreflang])'),
  page.locator('a[href*="/billing"]'),
  page.getByRole('button', { name: 'Upgrade' }),
  page.getByText('Premium', { exact: true }),
];

let stack: Stack;
let context: BrowserContext;
/** The visitor's tab. After the home page it moves only by clicks and the emailed link, never by `goto`. */
let visitor: Page;
/** A second tab of the same student, for the pages opened by address. */
let page: Page;

const mainNav = (name: string) => visitor.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true });

test.describe('free launch: tutor and billing flagged off', () => {
  test.describe.configure({ mode: 'serial' });
  test.beforeAll(async ({ browser }) => {
    test.skip(!(await webIsUp()), 'needs pnpm dev start: the student app does not answer on 127.0.0.1:3000');
    stack = localStack();
    await publishExam(stack);
    context = await browser.newContext({ baseURL: WEB_URL });
    await context.route('**/api/config/client.json', (route) => route.fulfill({ contentType: 'application/json', body: CLIENT_JSON }));
    visitor = await context.newPage();
    page = await context.newPage();
  });
  test.afterAll(async () => {
    await context?.close();
    await stack?.end();
  });

  /** Loads `path` and waits for the shell to apply client.json, which it fetches after hydration. */
  async function open(path: string): Promise<void> {
    const config = page.waitForResponse((res) => res.url().endsWith('/api/config/client.json'));
    await page.goto(path);
    await config;
  }

  test('visitor: the home page leads to an account with the privacy banner still open', async () => {
    await visitor.goto('/en');
    const banner = visitor.getByRole('button', { name: 'Essential only' });
    await see(banner).toBeVisible();
    await visitor.getByRole('main').getByRole('link', { name: 'Create account' }).click();
    await see(visitor).toHaveURL(/\/en\/sign-up$/);
    await see(banner).toBeVisible();
    expect(await register(visitor, stack)).toBe(`${WEB_URL}/en/dashboard`);
    await consentEssentialOnly(visitor);
  });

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

  test('visitor: the course shows its title, and its lesson and exercise work', async () => {
    await mainNav('Courses').click();
    await see(visitor.locator(`a[href="/en/courses/${COURSE}"]`)).toHaveText(COURSE_TITLE);
    await lessonWithExercise(visitor);
  });

  test('visitor: an exam gives a result and its solutions', async () => {
    await mainNav('Exams').click();
    await examToResult(visitor);
    await visitor.getByRole('button', { name: 'Show solutions' }).click();
    await see(visitor.getByRole('heading', { name: 'Solution', exact: true })).toBeVisible();
    await see(visitor.getByText('is continuous, so substitute')).toBeVisible();
  });

  test('a lesson with every widget type works', async () => {
    // The seeded lesson has no widgets: add them to its real bundle on the way to the page.
    const bundle = new RegExp(`/content/v1/en/.*${LESSON}.*\\.json$`);
    await page.route(bundle, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...((await response.json()) as object), widgets: WIDGETS } });
    });
    await open(`/en/courses/${COURSE}/lessons/${LESSON}`);
    await useWidgets(page);
    await page.unroute(bundle);
  });

  test('a planner item is added and two-step verification shows its QR code', async () => {
    await open('/en/planner');
    await page.getByLabel('Title').fill('E2E synthetic task');
    await page.getByLabel('Date and time').fill('2099-01-01T10:00');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await see(page.getByText('E2E synthetic task', { exact: true })).toBeVisible();
    await open('/en/account');
    await page.getByRole('button', { name: 'Set up two-step verification' }).click();
    await seeQrCode(page);
  });

  test('every student page opens in both languages', async () => {
    const result = new URL(visitor.url()).pathname.replace('/en/', '');
    const course = `courses/${COURSE}`;
    for (const locale of ['en', 'sv']) {
      for (const path of ['', 'dashboard', 'courses', course, `${course}/lessons/${LESSON}`, 'exams', result, 'planner', 'island', 'island/map', 'island/progress', 'inbox', 'account', 'tutor', 'pricing', 'billing', 'privacy', 'terms', 'cookies', 'no-such-page']) {
        await page.goto(`/${locale}/${path}`, { waitUntil: 'networkidle' });
        await see(page.getByRole('heading', { level: 1 }).first(), path).toBeVisible();
      }
    }
  });

  test('visitor: signing out from the account page leads back to the visitor home page', async () => {
    await mainNav('Account').click();
    await visitor.getByRole('button', { name: 'Sign out' }).click();
    await see(visitor).toHaveURL(/\/en$/);
    const main = visitor.getByRole('main');
    await see(main.getByRole('link', { name: 'Create account' })).toBeVisible();
    await see(main.getByRole('link', { name: 'Sign in' })).toBeVisible();
    for (const path of ['/en/sign-in', '/sv', '/sv/sign-in', '/sv/sign-up']) {
      await visitor.goto(path, { waitUntil: 'networkidle' });
      await see(visitor.getByRole('heading', { level: 1 })).toBeVisible();
    }
  });
});
