import AxeBuilder from '@axe-core/playwright';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { hasLocalStack, localStack, WEB_URL, webIsUp, type Stack } from '../support/stack.js';
import { test } from '../support/test.js';
import { COURSE, LESSON, LIMITS_TOPIC, NEXT_LESSON, EXAM_TITLE, publishExam, see, signUp } from './journey.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');

const PAGE_NAMES = ['dashboard', 'lesson', 'exercise', 'visual editor', 'practice set', 'exam list', 'exam attempt', 'exam result', 'planner', 'island', 'island, all open', 'account'];

/**
 * Faults axe finds today, per page: `<page>: <rule id>` and a short reason. The list only shrinks: a fault that is fixed
 * must be deleted here (the test fails on a stale entry), and a new serious or critical one on another page or of
 * another rule fails the test. Keys are per page and rule: a new element with the same rule on a listed page is not
 * caught until its entry is removed.
 * Found by the first run in CI.
 */
const KNOWN: Record<string, string> = {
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

  test('visual editor', async () => {
    await page.goto(`/sv/courses/${COURSE}/lessons/${NEXT_LESSON}`);
    await page.getByRole('button', { name: 'Öppna den visuella redigeraren' }).first().click();
    const editor = page.locator('math-field').first();
    await expect(editor).toBeFocused();
    await page.keyboard.type('1/sqrt2');
    // A phone opens the keyboard by itself.
    await editor.getByRole('button', { name: 'Visa eller dölj tangentbordet' }).click();
    await see(page.locator('.ML__keyboard')).toBeVisible();
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await audit('visual editor');
    }
    await page.getByRole('button', { name: 'Skriv som text' }).first().click();
    await expect(page.locator('.ML__keyboard')).toHaveCount(0);
  });

  test('island, all open', async () => {
    // A new student has no numbers yet, so the browser gets the answers of the routes instead (ADR-0063).
    const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
    const topic = (topicId: string, mastery: number) => ({ topicId, mastery, reviewOn: day(1), lastPractisedOn: day(9), answers: 14, firstTries: 12, right: 5, rightWithHint: 2, mistakes: { open: 3, repaired: 4 }, lastFive: [true, false, true] });
    const answers = {
      '**/api/adaptive/v1/insights': {
        answersAvailable: true,
        findings: [{ code: 'OPEN_MISTAKES', kind: 'fact', open: 3, wrong: 7 }],
        firstTries: 120,
        levels: ['easy', 'medium', 'hard'].map((difficulty) => ({ difficulty, firstTries: 40, right: 26, groups: [{ until: day(20), right: 11 }, { until: day(5), right: 15 }] })),
        mistakes: { open: 3, repaired: 4 },
        reviewToday: [],
        topics: [topic(LIMITS_TOPIC, 0.2), topic('01JDEVE2EEXTRAT0P1C0000010', 0.5), topic('01JDEVE2EEXTRAT0P1C0000011', 0.9)],
      },
      '**/api/adaptive/v1/dashboard': {
        progress: [{ date: day(14), mastery: 0.3 }, { date: day(1), mastery: 0.5 }],
        strengths: [],
        weaknesses: [],
        studyHabits: { activeDaysLast30: 12, avgSessionMin: 25 },
        streak: { current: 3, longest: 5 },
        examResults: [{ date: day(30), share: 0.4, passed: false }, { date: day(3), share: 0.7, passed: true }],
        examTopics: [{ topicId: LIMITS_TOPIC, lostPoints: 4 }],
      },
      '**/api/planner/v1/habits': { days: [], currentStreak: 3, longestStreak: 5 },
      '**/api/gamification/v1/progress': { days: [{ date: day(8), xp: 20, focusMin: 50 }, { date: day(0), xp: 10, focusMin: 25 }], topics: [] },
    };
    for (const [url, json] of Object.entries(answers)) await page.route(url, (route) => route.fulfill({ json }));
    // The tables are read at the narrow width; from 60rem on the charts stand open and their tables are closed again.
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto('/sv/island');
    await page.getByText('Visa mer om mina studier').click();
    const topics = page.getByRole('region', { name: 'Dina ämnen' });
    await topics.getByRole('button').first().click();
    await see(topics.getByRole('link')).toBeVisible();
    for (const name of ['Visa detaljer', 'Visa som tabell']) for (const line of await page.getByText(name, { exact: true }).all()) await line.click();
    await see(page.getByRole('table').first()).toBeVisible();
    await audit('island, all open');
    for (const url of Object.keys(answers)) await page.unroute(url);
  });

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
    const keys = Object.keys(KNOWN);
    expect(keys.filter((key) => !PAGE_NAMES.includes(key.split(': ')[0] ?? '')), 'KNOWN key of no page').toEqual([]);
    expect(keys.filter((key) => audited.has(key.split(': ')[0] ?? '') && !seen.has(key))).toEqual([]);
  });
});
