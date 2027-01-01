import { expect, type Locator, type Page } from '@playwright/test';
import { hasLocalStack, WEB_URL, webIsUp } from '../support/stack.js';
import { test } from '../support/test.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');
test.beforeAll(async () => {
  test.skip(!(await webIsUp()), 'needs pnpm dev start: the student app does not answer on 127.0.0.1:3000');
});

const IDS = ['1', '2', '3', '4', '5', '6', '7', '8'];
const TOPICS = ['Limits', 'Derivatives', 'Integrals'].map((title, i) => ({ topicId: `T${i}`, title, hasExercises: true }));

/** `courses` courses of one chapter with eight lessons, of which `done` are done, and an exam in 12 days. Every answer comes from here. */
async function open(page: Page, path: string, done: number, exam: object = { courseId: 'C' }, { courses = 1, down = /^$/ } = {}) {
  // With none started the catalogue has two, so that the student has to choose.
  const ids = ['C', 'D', 'E', 'F', 'G', 'H'].slice(0, courses || 2);
  const lessons = { lessons: IDS.slice(0, done).map((lessonId) => ({ lessonId, status: 'completed' })) };
  const answers: Record<string, unknown> = {
    '/api/config/client.json': { modules: {} },
    '/content/v1/en/catalog.json': { locale: 'en', courses: ids.map((courseId) => ({ courseId, title: courseId === 'C' ? 'Calculus' : `Course ${courseId}`, premium: false, topics: TOPICS })) },
    '/api/content/v1/progress': { items: ids.slice(0, courses).map((courseId) => ({ courseId, lessonsCompleted: done, lessonsTotal: IDS.length, lastActivityAt: new Date().toISOString() })) },
    '/api/gamification/v1/island': { weekStart: '2027-01-04', biome: 'tropical', xp: 133, xpPerLevel: 40, level: 4, topics: [], today: { date: '2027-01-06', xp: 22, focusMin: 0, selfReportedXp: 0, selfReportedMax: 20 }, dailyGoal: 40 },
    '/api/planner/v1/habits': { days: [], currentStreak: 4, longestStreak: 4 },
    '/api/planner/v1/items': { items: [{ itemId: 'I', type: 'examDate', title: 'Final', dueAt: new Date(Date.now() + 12 * 86_400_000).toISOString(), reminders: [], completed: false, ...exam }] },
    '/api/adaptive/v1/mastery': { items: [{ topicId: 'T0', mastery: 0.2 }] },
    '/api/adaptive/v1/recommendations': { items: [] },
    '/api/exams/v1/exam-templates': { items: [{ templateId: 'X', courseId: 'C', title: 'Practice exam', durationSec: 3600, questionCount: 3, premium: false }] },
    '/api/exams/v1/exams': { items: [], nextCursor: null },
  };
  for (const courseId of ids) {
    answers[`/content/v1/en/courses/${courseId}/outline.json`] = { courseId, title: 'Calculus', chapters: [{ chapterId: 'K', title: 'Limits', lessons: IDS.map((lessonId) => ({ lessonId, title: `Lesson ${lessonId}`, premium: false })) }] };
    answers[`/api/content/v1/progress/courses/${courseId}`] = lessons;
  }
  await page.route(/\/(api|content)\//, async (route) => {
    const { pathname } = new URL(route.request().url());
    // The planner last, as on a slow connection.
    if (pathname.startsWith('/api/planner')) await new Promise((resolve) => setTimeout(resolve, 800));
    const json = down.test(pathname) ? undefined : answers[pathname];
    await (json === undefined ? route.fulfill({ status: 503, json: { status: 503, code: 'MAINTENANCE' } }) : route.fulfill({ json }));
  });
  await page.goto(`${WEB_URL}/en/${path}`);
}

const top = async (locator: Locator) => (await locator.boundingBox())?.y ?? NaN;

/** "Continue" of the first course stands whole above the tab bar, or above the edge of a wide screen. */
async function onFirstScreen(page: Page, height: number) {
  const go = page.locator('.qm-active a.qm-button:not(.qm-button-secondary)');
  await expect(go).toHaveCount(1);
  const bar = (page.viewportSize()?.width ?? 0) < 960 ? await top(page.locator('.qm-nav-tabs')) : height;
  expect((await top(go)) + ((await go.boundingBox())?.height ?? NaN)).toBeLessThan(bar);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

for (const [width, height] of [[1000, 800], [1150, 800], [1366, 768]] as const) {
  test(`dashboard at ${width}x${height}: "Continue" stands well inside the first screen, beside the sidebar, and says which lesson it opens`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, 'dashboard', 2);
    await expect(page.getByRole('link', { name: 'To the island' })).toBeVisible();
    const go = await page.getByRole('link', { name: 'Continue' }).boundingBox();
    expect((go?.y ?? NaN) + (go?.height ?? NaN)).toBeLessThanOrEqual(0.75 * height);
    const rail = await page.locator('.qm-app-nav').boundingBox();
    expect([rail?.x, rail?.width]).toEqual([0, 76]);
    const card = page.locator('.qm-active-list > li');
    await expect(page.getByRole('link', { name: 'Continue' })).toHaveAccessibleDescription('Calculus Lesson 3');
    for (const once of ['Calculus', '2 of 8 lessons']) await expect(card.getByText(once)).toHaveCount(1);
    await expect(card.getByText('Chapter 1 of 1')).toHaveCount(0);
    // The last done lesson, the current one and the next three, then all of them.
    await expect(card.locator('ol > li')).toHaveCount(5);
    await expect(card.locator('[aria-current=step]')).toHaveText('Lesson 3');
    await page.getByRole('link', { name: 'Continue' }).focus();
    for (const name of [/^Lesson 2 ?, done$/, /^Lesson 3$/, /^Lesson 4 ?, not done yet$/, /^Lesson 5/, /^Lesson 6/, /^All lessons$/]) {
      await page.keyboard.press('Tab');
      const link = card.getByRole('link', { name });
      await expect(link).toBeFocused();
      await expect(link).toBeInViewport({ ratio: 1 });
    }
  });
}

for (const [width, height] of [[390, 844], [1366, 768]] as const) {
  for (const courses of [0, 1, 2, 4, 6]) {
    test(`dashboard at ${width}x${height}: the first course is on the first screen with ${courses} active courses`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page, 'dashboard', 2, undefined, { courses });
      await expect(page.getByRole('link', { name: 'To the island' })).toBeVisible();
      if (courses === 0) {
        await expect(page.getByRole('region', { name: 'Choose a course' }).getByRole('link')).toHaveCount(2);
        return;
      }
      await expect(page.locator('.qm-active-list > li')).toHaveCount(Math.min(courses, 4));
      await expect(page.getByText('2 of 8 lessons').first()).toBeVisible();
      await onFirstScreen(page, height);
    });
  }

  test(`dashboard at ${width}x${height}: with every module down the courses are there, without an island`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, 'dashboard', 2, undefined, { courses: 2, down: /^\/api\/(gamification|adaptive|planner)\// });
    await expect(page.locator('.qm-active-list > li')).toHaveCount(2);
    await expect(page.locator('.qm-dash-top')).toHaveCount(0);
    await onFirstScreen(page, height);
  });

  test(`exams at ${width}x${height}: the readiness keeps its place, so "Start exam" does not move`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, 'exams', 2);
    const start = page.getByRole('button', { name: 'Start exam' });
    await expect(start).toBeVisible();
    const before = (await start.boundingBox())?.y;
    const card = page.getByRole('region', { name: 'Exam readiness' });
    await expect(card.getByRole('link', { name: 'Limits' })).toBeVisible();
    await expect(card).toContainText('2 more topics');
    expect((await start.boundingBox())?.y).toBe(before);
  });

  test(`exams at ${width}x${height}: an exam date without a course moves nothing either`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, 'exams', 2, {});
    const start = page.getByRole('button', { name: 'Start exam' });
    await expect(start).toBeVisible();
    const before = (await start.boundingBox())?.y;
    await expect(page.getByRole('button', { name: 'Show topics' })).toBeVisible();
    expect((await start.boundingBox())?.y).toBe(before);
  });
}

test('exams: only "Start exam" is filled, also when the exam date has no course', async ({ page }) => {
  await open(page, 'exams', 2, {});
  const colour = (name: string) => page.getByRole('button', { name }).evaluate((e) => getComputedStyle(e).backgroundColor);
  await expect(page.getByRole('button', { name: 'Show topics' })).toBeVisible();
  expect(await colour('Show topics')).toBe(await colour('Practise my weak topics'));
  expect(await colour('Show topics')).not.toBe(await colour('Start exam'));
});
