import AxeBuilder from '@axe-core/playwright';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { hasLocalStack, localStack, WEB_URL, webIsUp, type Stack } from '../support/stack.js';
import { test } from '../support/test.js';
import { COURSE, COURSE_TITLE, LESSON, LIMITS_TOPIC, NEXT_LESSON, EXAM_TITLE, publishExam, see, signUp } from './journey.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');

const PAGE_NAMES = ['dashboard', 'lesson', 'exercise', 'visual editor', 'practice set', 'exam list', 'exam attempt', 'exam result', 'planner', 'island', 'island, all open', 'account', 'progress', 'mistakes', 'notes', 'inbox', 'review', 'courses', 'library', 'book contents', 'book section'];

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
async function audit(name: string, atEachWidth?: () => Promise<void>): Promise<void> {
  audited.add(name);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    // The h1 is server-rendered, but the content is not: while it loads the page holds only a status line, with no
    // heading, form, list or button. Lesson and practice pages hold a button or form once they render.
    await see(page.getByRole('main').locator('h2, button, form, ul').locator('visible=true').first()).toBeVisible();
    await atEachWidth?.();
    const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    for (const v of violations.filter((x) => x.impact === 'serious' || x.impact === 'critical')) {
      const key = `${name}: ${v.id}`;
      seen.add(key);
      if (!(key in KNOWN)) failures.push(`${key} at ${width}px (${v.impact}): ${v.help}\n  ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join('\n  ')}`);
    }
  }
}

/** A browser lays out the blocks of a book far below, and draws their figures, only when they come near: goes past all of them. */
const scrollThrough = () =>
  page.evaluate(async () => {
    const show = (top: number) => {
      window.scrollTo({ top, behavior: 'instant' });
      return new Promise((done) => requestAnimationFrame(() => setTimeout(done, 100)));
    };
    for (let top = 0; top < document.documentElement.scrollHeight; top += window.innerHeight) await show(top);
    await show(0);
  });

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

  const book = '/sv/library/austin-linear-algebra';
  // The menu satisfies the wait of `audit` before the book's files have come, so each page names what it waits for.
  const library: [string, string, string][] = [
    ['library', '/sv/library', 'main .qm-book-shelf a'],
    ['book contents', book, 'main .qm-book-chapters a'],
    // A formula of the text, and the button that the marks put on a paragraph.
    ['book section', `${book}/sec-eigen-intro`, '.qm-book-text:has(.katex) .qm-block-button'],
  ];
  for (const [name, path, shows] of library) {
    test(name, async () => {
      await page.goto(path);
      await see(page.locator(shows).first()).toBeAttached();
      await audit(name, name === 'book section' ? scrollThrough : undefined);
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

  test('dashboard, all open', async () => {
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
      '**/api/planner/v1/habits': { days: Array.from({ length: 91 }, (_, i) => ({ date: day(90 - i), active: i > 87 })), currentStreak: 3, longestStreak: 5 },
      '**/api/gamification/v1/progress': { days: [{ date: day(8), xp: 20, focusMin: 50 }, { date: day(0), xp: 10, focusMin: 25 }], topics: [] },
    };
    for (const [url, json] of Object.entries(answers)) await page.route(url, (route) => route.fulfill({ json }));
    // The tables are read at the narrow width; from 60rem on the charts stand open and their tables are closed again.
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto('/sv/dashboard');
    await page.getByText('Statistik, ämnen och vanor').click();
    const topics = page.getByRole('region', { name: 'Dina ämnen' });
    await topics.getByRole('button').first().click();
    await see(topics.getByRole('link')).toBeVisible();
    for (const name of ['Visa detaljer', 'Visa som tabell']) for (const line of await page.getByText(name, { exact: true }).all()) await line.click();
    await see(page.getByRole('table').first()).toBeVisible();
    await audit('dashboard, all open');
    for (const url of Object.keys(answers)) await page.unroute(url);
  });

  // A new student has nothing on most of these, so the browser gets the answers of the routes instead, as above.
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  const at = (ago: number) => `${day(ago)}T12:00:00Z`;
  const id = (n: number) => `01JE2EA11Y000000000000000${n}`;
  /** The seeded numeric and multiple-choice exercises on limits: content and exams serve them for real. */
  const [numeric, choice] = ['01JDEVSEEDEXERC1SE10000000', '01JDEVSEEDEXERC1SE20000000'];
  const filled: { name: string; path: string; shows: string; answers: [RegExp, object][] }[] = [
    {
      name: 'progress',
      path: '/sv/island/progress',
      shows: 'main li:has-text("Tio dagar")',
      answers: [
        [/\/api\/gamification\/v1\/progress$/, { days: [{ date: day(40), xp: 60, focusMin: 90 }, { date: day(8), xp: 20, focusMin: 50 }, { date: day(0), xp: 10, focusMin: 25 }], topics: [{ topicId: LIMITS_TOPIC, xp: 90, focusMin: 165 }] }],
        [/\/api\/gamification\/v1\/achievements$/, { items: [{ achievementId: id(1), title: { sv: 'Första provet', en: 'First exam' }, unlockedAt: at(3), progress: { current: 1, target: 1 } }, { achievementId: id(2), title: { sv: 'Tio dagar', en: 'Ten days' }, progress: { current: 3, target: 10 } }] }],
        [/\/api\/adaptive\/v1\/mastery$/, { items: [{ topicId: LIMITS_TOPIC, mastery: 0.8 }, { topicId: id(3), mastery: 0.3 }] }],
      ],
    },
    {
      name: 'mistakes',
      path: '/sv/mistakes',
      shows: 'main .qm-exercise',
      answers: [[/\/api\/exams\/v1\/mistakes$/, { items: [numeric, choice].map((exerciseId, i) => ({ attemptId: id(i), exerciseId, topicIds: [LIMITS_TOPIC], status: 'GRADED', correct: false, score: 0, maxScore: 1, submittedAt: at(2) })), nextCursor: null }]],
    },
    {
      name: 'notes',
      path: '/sv/notes',
      shows: 'main .qm-note-text',
      answers: [
        [
          /\/api\/content\/v1\/notes$/,
          {
            items: [
              { lessonId: LESSON, courseId: COURSE, courseTitle: COURSE_TITLE, lessonTitle: 'Gränsvärden', text: 'Kom ihåg att prova insättning först.', version: '1', bookmarked: true },
              { lessonId: NEXT_LESSON, courseId: COURSE, courseTitle: null, lessonTitle: null, text: '', version: null, bookmarked: true },
            ],
            nextCursor: 'more',
          },
        ],
      ],
    },
    {
      name: 'inbox',
      path: '/sv/inbox',
      shows: 'main li:has-text("Dags att repetera")',
      answers: [
        [
          /\/api\/notifications\/v1\/inbox\?/,
          {
            items: [false, true].map((read, i) => ({ notificationId: id(i), kind: 'reminder', title: { sv: 'Dags att repetera', en: 'Time to review' }, body: { sv: 'Gränsvärden väntar på dig.', en: 'Limits are waiting for you.' }, link: '/planner', read, createdAt: at(i) })),
            nextCursor: 'more',
          },
        ],
      ],
    },
    {
      name: 'review',
      path: '/sv/practice/review',
      shows: 'main .qm-exercise',
      answers: [[/\/api\/adaptive\/v1\/dashboard$/, { reviewToday: [{ topicId: LIMITS_TOPIC, courseId: COURSE, exerciseIds: [numeric, choice] }] }]],
    },
    { name: 'courses', path: '/sv/courses', shows: `main a[href="/sv/courses/${COURSE}"]`, answers: [] },
  ];
  for (const { name, path, shows, answers } of filled) {
    test(name, async () => {
      for (const [url, json] of answers) await page.route(url, (route) => route.fulfill({ json }));
      for (const theme of ['dark', 'light']) {
        await context.addCookies([{ name: 'qm-theme', value: theme, url: WEB_URL }]);
        await page.goto(path);
        await see(page.locator(shows).first()).toBeVisible();
        // What stands folded away is read too.
        for (const line of await page.locator('main summary').locator('visible=true').all()) await line.click();
        await audit(name);
      }
      await context.clearCookies({ name: 'qm-theme' });
      for (const [url] of answers) await page.unroute(url);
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
    const keys = Object.keys(KNOWN);
    expect(keys.filter((key) => !PAGE_NAMES.includes(key.split(': ')[0] ?? '')), 'KNOWN key of no page').toEqual([]);
    expect(keys.filter((key) => audited.has(key.split(': ')[0] ?? '') && !seen.has(key))).toEqual([]);
  });
});
