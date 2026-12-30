import { expect, type Page } from '@playwright/test';
import { hasLocalStack, WEB_URL, webIsUp } from '../support/stack.js';
import { test } from '../support/test.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');
test.beforeAll(async () => {
  test.skip(!(await webIsUp()), 'needs pnpm dev start: the student app does not answer on 127.0.0.1:3000');
});

const IDS = ['1', '2', '3', '4', '5', '6', '7', '8'];
const TOPICS = ['Limits', 'Derivatives', 'Integrals'].map((title, i) => ({ topicId: `T${i}`, title, hasExercises: true }));

/** A course of one chapter with eight lessons, of which `done` are done, and an exam in 12 days. Every answer comes from here. */
async function open(page: Page, path: string, done: number, exam: object = { courseId: 'C' }) {
  const answers: Record<string, unknown> = {
    '/api/config/client.json': { modules: {} },
    '/content/v1/en/catalog.json': { locale: 'en', courses: [{ courseId: 'C', title: 'Calculus', premium: false, topics: TOPICS }] },
    '/content/v1/en/courses/C/outline.json': { courseId: 'C', title: 'Calculus', chapters: [{ chapterId: 'K', title: 'Limits', lessons: IDS.map((lessonId) => ({ lessonId, title: `Lesson ${lessonId}`, premium: false })) }] },
    '/api/content/v1/progress/courses/C': { lessons: IDS.slice(0, done).map((lessonId) => ({ lessonId, status: 'completed' })) },
    '/api/planner/v1/habits': { days: [], currentStreak: 4, longestStreak: 4 },
    '/api/planner/v1/items': { items: [{ itemId: 'I', type: 'examDate', title: 'Final', dueAt: new Date(Date.now() + 12 * 86_400_000).toISOString(), reminders: [], completed: false, ...exam }] },
    '/api/adaptive/v1/mastery': { items: [{ topicId: 'T0', mastery: 0.2 }] },
    '/api/adaptive/v1/recommendations': { items: [] },
    '/api/exams/v1/exam-templates': { items: [{ templateId: 'X', courseId: 'C', title: 'Practice exam', durationSec: 3600, questionCount: 3, premium: false }] },
    '/api/exams/v1/exams': { items: [], nextCursor: null },
  };
  await page.route(/\/(api|content)\//, async (route) => {
    const { pathname } = new URL(route.request().url());
    // The planner last, as on a slow connection.
    if (pathname.startsWith('/api/planner')) await new Promise((resolve) => setTimeout(resolve, 800));
    const json = answers[pathname];
    await (json === undefined ? route.fulfill({ status: 503, json: { status: 503, code: 'MAINTENANCE' } }) : route.fulfill({ json }));
  });
  await page.goto(`${WEB_URL}/en/${path}`);
}

for (const [width, height] of [[390, 844], [1366, 768]] as const) {
  for (const done of [0, 2, 5, 7]) {
    test(`dashboard at ${width}x${height}: the current lesson is on the first screen with ${done} of 8 lessons done`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page, 'dashboard', done);
      const current = page.locator('[aria-current=step]');
      await expect(current).toContainText(`Lesson ${done + 1}`);
      await expect(page.getByText(`${done} of 8 lessons done`)).toBeVisible();
      await expect(page.getByText('day streak')).toBeVisible();
      const node = (await current.locator('.qm-path-node').boundingBox()) ?? { y: NaN, height: NaN };
      const bar = width < 768 ? ((await page.locator('.qm-app-nav').boundingBox())?.y ?? NaN) : height;
      expect(node.y + node.height).toBeLessThan(bar);
      expect(await page.locator('.qm-path-nodes').first().locator('[data-state=done]').locator('visible=true').count()).toBe(Math.min(done, 1));
    });
  }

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
