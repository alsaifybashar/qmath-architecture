import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { hasLocalStack, localStack, WEB_URL, webIsUp, type Stack } from '../support/stack.js';
import { test } from '../support/test.js';
import { COURSE, LESSON, LIMITS_TOPIC, NEXT_LESSON, EXAM_TITLE, publishExam, see, signUp } from './journey.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');

/**
 * Faults axe finds today, per page: `<page>: <rule id>` and a short reason. The list only shrinks: a fault that is fixed
 * must be deleted here (the test fails on a stale entry), and a new serious or critical one fails the test.
 * Empty until the first run against the stack: add what it finds, with the reason, in the PR that reports it.
 */
const KNOWN: Record<string, string> = {};

const WIDTHS = [390, 1280];
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

let stack: Stack;
let page: Page;
const seen = new Set<string>();

/** Runs axe on the open page at each width; serious and critical faults that are not in KNOWN fail the test. */
async function audit(name: string): Promise<void> {
  const failures: string[] = [];
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    // The page has rendered when its h1 is there (the island's canvas has no text to wait for).
    await see(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    for (const v of violations.filter((x) => x.impact === 'serious' || x.impact === 'critical')) {
      const key = `${name}: ${v.id}`;
      seen.add(key);
      if (!(key in KNOWN)) failures.push(`${key} at ${width}px (${v.impact}): ${v.help}\n  ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join('\n  ')}`);
    }
  }
  expect(failures, `new accessibility faults on ${name}`).toEqual([]);
}

test.describe('accessibility of the signed-in pages, in Swedish, at 390 and 1280 px (NFR-12)', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async ({ browser }) => {
    test.skip(!(await webIsUp()), 'needs pnpm dev start: the student app does not answer on 127.0.0.1:3000');
    stack = localStack();
    await publishExam(stack);
    page = await browser.newPage({ baseURL: WEB_URL });
    await signUp(page, stack);
  });
  test.afterAll(async () => {
    await page?.close();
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

  test('every known fault is still there', () => {
    expect(Object.keys(KNOWN).filter((key) => !seen.has(key))).toEqual([]);
  });
});
