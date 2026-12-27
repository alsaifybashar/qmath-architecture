import AxeBuilder from '@axe-core/playwright';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { hasLocalStack, localStack, WEB_URL, webIsUp, type Stack } from '../support/stack.js';
import { test } from '../support/test.js';
import { COURSE, LESSON, LIMITS_TOPIC, NEXT_LESSON, EXAM_TITLE, publishExam, see, signUp } from './journey.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');

/**
 * Faults axe finds today, per page: `<page>: <rule id>` and a short reason. The list only shrinks: a fault that is fixed
 * must be deleted here (the test fails on a stale entry), and a new serious or critical one fails the test.
 * Found by the first run in CI.
 */
const KNOWN: Record<string, string> = {
  'dashboard: target-size': 'the footer link to the privacy page (components/shell/app-nav.tsx, on every signed-in page) is smaller than 24 px',
  'lesson: target-size': 'the footer link to the privacy page (components/shell/app-nav.tsx, on every signed-in page) is smaller than 24 px',
  'exercise: target-size': 'the footer link to the privacy page (components/shell/app-nav.tsx, on every signed-in page) is smaller than 24 px',
  'practice set: target-size': 'the footer link to the privacy page (components/shell/app-nav.tsx, on every signed-in page) is smaller than 24 px',
  'exam list: target-size': 'the footer link to the privacy page (components/shell/app-nav.tsx, on every signed-in page) is smaller than 24 px',
  'exam attempt: target-size': 'the footer link to the privacy page (components/shell/app-nav.tsx, on every signed-in page) is smaller than 24 px',
  'exam result: target-size': 'the footer link to the privacy page (components/shell/app-nav.tsx, on every signed-in page) is smaller than 24 px',
  'planner: target-size': 'the footer link to the privacy page (components/shell/app-nav.tsx, on every signed-in page) is smaller than 24 px',
  'island: target-size': 'the footer link to the privacy page (components/shell/app-nav.tsx, on every signed-in page) is smaller than 24 px',
  'account: target-size': 'the footer link to the privacy page (components/shell/app-nav.tsx, on every signed-in page) is smaller than 24 px',
  'exercise: label-content-name-mismatch': 'the keys of the maths keypad (features/exams/maths-keys.tsx) have an aria-label that does not contain their visible text, such as "Upphöjt till 2" for x²',
};

const WIDTHS = [390, 1280];
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

let stack: Stack;
let context: BrowserContext;
let page: Page;
const failures: string[] = [];
const seen = new Set<string>();
const audited = new Set<string>();

/** Runs axe on the open page at each width; serious and critical faults that are not in KNOWN are collected, and the last test fails on them. */
async function audit(name: string): Promise<void> {
  audited.add(name);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    // The h1 is server-rendered, but the content is not: while it loads the page holds only a status line, with no
    // heading, form, list or button. Lesson and practice pages hold a button or form once they render.
    await see(page.getByRole('main').locator('h2, button, form, ul').locator('visible=true').first()).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    for (const v of violations.filter((x) => x.impact === 'serious' || x.impact === 'critical')) {
      const key = `${name}: ${v.id}`;
      seen.add(key);
      if (!(key in KNOWN)) failures.push(`${key} at ${width}px (${v.impact}): ${v.help}\n  ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join('\n  ')}`);
    }
  }
}

test.describe('accessibility of the signed-in pages, in Swedish, at 390 and 1280 px (NFR-12)', () => {
  // Not serial: one faulty page must not skip the pages after it.

  test.beforeAll(async ({ browser }) => {
    test.skip(!(await webIsUp()), 'needs pnpm dev start: the student app does not answer on 127.0.0.1:3000');
    stack = localStack();
    await publishExam(stack);
    // AxeBuilder opens a page in the page's context, which browser.newPage() does not allow.
    context = await browser.newContext({ baseURL: WEB_URL });
    page = await context.newPage();
    await signUp(page, stack);
  });
  test.afterAll(async () => {
    await context?.close();
    await stack?.end();
  });

  const pages: [string, string][] = [
    ['dashboard', '/sv/dashboard'],
    ['lesson', `/sv/courses/${COURSE}/lessons/${LESSON}`],
    // The seeded lesson with the exercises of the other types.
    ['exercise', `/sv/courses/${COURSE}/lessons/${NEXT_LESSON}`],
    ['practice set', `/sv/practice/${COURSE}/${LIMITS_TOPIC}`],
    ['exam list', '/sv/exams'],
    ['planner', '/sv/planner'],
    ['island', '/sv/island'],
    ['account', '/sv/account'],
  ];
  for (const [name, path] of pages) {
    test(name, async () => {
      await page.goto(path);
      await audit(name);
    });
  }

  test('exam attempt and result', async () => {
    await page.goto('/en/exams');
    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByRole('listitem').filter({ hasText: EXAM_TITLE }).getByRole('button', { name: 'Start exam' }).click();
    await see(page).toHaveURL(/\/en\/exams\/[0-9A-Z]{26}$/);
    const attempt = new URL(page.url()).pathname;
    await page.getByLabel('Your answer').fill('7');
    await see(page.getByText('All answers saved')).toBeVisible();
    await page.goto(attempt.replace('/en/', '/sv/'));
    await audit('exam attempt');
    // The attempt is still open: submit it in English, as the other journeys do.
    await page.goto(attempt);
    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByRole('button', { name: 'Submit exam' }).click();
    await see(page).toHaveURL(/\/en\/exams\/[0-9A-Z]{26}\/result$/);
    await page.goto(`${attempt.replace('/en/', '/sv/')}/result`);
    await audit('exam result');
  });

  test('no new fault, and every known fault is still there', () => {
    expect(failures, 'new accessibility faults').toEqual([]);
    expect(Object.keys(KNOWN).filter((key) => audited.has(key.split(': ')[0] ?? '') && !seen.has(key))).toEqual([]);
  });
});
