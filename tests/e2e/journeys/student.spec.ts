import { expect, type Page } from '@playwright/test';
import { hasLocalStack, localStack, pump, SETTLE, WEB_URL, webIsUp, type Stack } from '../support/stack.js';
import { test } from '../support/test.js';
import { COURSE, LESSON, LIMITS_TOPIC, disableTutor, examToResult, lessonWithExercise, openLandmarks, openMore, publishExam, see, signUp } from './journey.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');

let stack: Stack;
let page: Page;

test.beforeAll(async () => {
  test.skip(!(await webIsUp()), 'needs pnpm dev start: the student app does not answer on 127.0.0.1:3000');
  stack = localStack();
  await publishExam(stack);
});

test.afterAll(async () => {
  await stack?.end();
});

async function takeLesson(): Promise<void> {
  await page.goto('/en/courses');
  await lessonWithExercise(page);
}

async function takeExam(): Promise<void> {
  await page.goto('/en/exams');
  await examToResult(page);
}

// Each group is one new student walking through the app in a browser page of its own, so its steps run in order and
// the groups do not depend on each other.
test.describe('student journey: sign-up → lesson → tutor → exam → dashboard', () => {
  test.describe.configure({ mode: 'serial' });
  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage({ baseURL: WEB_URL });
  });
  test.afterAll(async () => {
    await page?.close();
  });
  let landed = '';

  test('sign-up: a new student confirms the email and lands on the dashboard', async () => {
    landed = await signUp(page, stack);
  });

  test('sign-up: the confirmation link keeps the student on the app origin', () => {
    expect(landed).toBe(`${WEB_URL}/en/dashboard`);
  });

  test('search: with every API down, the student finds a lesson in both languages', async () => {
    await page.route('**/api/**', (route) => route.abort());
    try {
      for (const [locale, field, query, title] of [
        ['en', 'Search for a lesson, topic or heading', 'LIMITS', 'Limits'],
        ['sv', 'Sök efter en lektion, ett ämne eller en rubrik', 'gränsvärden', 'Gränsvärden'],
      ] as const) {
        await page.goto(`/${locale}/courses`);
        await see(page.getByLabel(field)).toBeVisible();
        await page.getByLabel(field).fill(query);
        const result = page.getByRole('search').getByRole('link', { name: title });
        await see(result).toHaveAttribute('href', `/${locale}/courses/${COURSE}/lessons/${LESSON}`);
        await result.press('Enter');
        await see(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
      }
    } finally {
      await page.unroute('**/api/**');
    }
  });

  test('lesson: the lesson renders and its exercise is graded', takeLesson);

  test('tutor: the lesson opens the tutor on itself', async () => {
    await page.getByRole('link', { name: 'Ask the tutor about this lesson' }).click();
    await see(page).toHaveURL(new RegExp(`/en/tutor\\?contextType=lesson&contextId=${LESSON}&lessonVersion=\\d+$`));
    await see(page.getByLabel('Your question')).toBeVisible();
  });

  test('tutor: the tutor answers a question', () => {
    test.skip(true, 'Needs the AWS Bedrock account: the local stack has no Bedrock, and nothing runs this suite against dev yet (localStack refuses hosted URLs)');
  });

  test('exam: the student takes an exam and sees the graded result', takeExam);

  test('dashboard and island: the study day, and the exercise and the exam make the lesson topic a strength', async () => {
    // Mastery of 0.7 or more makes a strength; one correct exercise alone stays below it.
    await expect(async () => {
      await pump(stack);
      const dashboard = (await (await page.request.get('/api/adaptive/v1/dashboard')).json()) as { strengths: { topicId: string }[] };
      expect(dashboard.strengths.map((t) => t.topicId)).toEqual([LIMITS_TOPIC]);
    }).toPass(SETTLE);
    await expect(async () => {
      await pump(stack);
      await page.goto('/en/dashboard');
      const numbers = page.locator('.qm-analytics-numbers');
      await expect(numbers).toContainText('1 day streak');
      // Or the day after, when the run passes midnight.
      await expect(numbers).toContainText(/Done today|Study today/);
      await expect(numbers).toContainText(/\d+ (of 40 )?XP today/);
      await openMore(page);
      await expect(page.getByRole('region', { name: 'Exam results' })).toContainText('% in your latest exam, passed');
      await page.getByRole('link', { name: 'To the island' }).click();
      await expect(page).toHaveURL(/\/en\/island$/);
      await openLandmarks(page);
      await expect(page.locator('details.qm-isle-marks').getByRole('listitem').filter({ hasText: 'Limits' })).toContainText('Strong');
    }).toPass(SETTLE);
  });
});

test.describe('tutor disabled: lessons and exams still work (NFR-02)', () => {
  test.describe.configure({ mode: 'serial' });
  // The page opens after the change: client.json has no max-age, so a browser that read it before may keep the old copy.
  let restoreTutor: (() => Promise<void>) | undefined;
  test.beforeAll(async ({ browser }) => {
    restoreTutor = await disableTutor(stack);
    page = await browser.newPage({ baseURL: WEB_URL });
    await signUp(page, stack);
  });
  test.afterAll(async () => {
    await restoreTutor?.();
    await page?.close();
  });

  test('tutor: its routes answer 503 MAINTENANCE and its page says so', async () => {
    const quota = await page.request.get('/api/tutor/v1/quota');
    expect(quota.status()).toBe(503);
    expect(await quota.json()).toMatchObject({ code: 'MAINTENANCE' });
    await page.goto(`/en/tutor?contextType=lesson&contextId=${LESSON}&lessonVersion=1`);
    await see(page.getByRole('status').filter({ hasText: /maintenance/i })).toBeVisible();
    await see(page.getByLabel('Your question')).toHaveCount(0);
  });

  test('lesson: the lesson renders and its exercise is graded', takeLesson);

  test('exam: the student takes an exam and sees the graded result', takeExam);
});
