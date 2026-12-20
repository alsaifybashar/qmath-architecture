import { expect, test, type Page } from '@playwright/test';
import { hasLocalStack, localStack, pump, SETTLE, WEB_URL, webIsUp, type Stack } from '../support/stack.js';
import { COURSE, EXAM_TITLE, LESSON, LIMITS_TOPIC, disableTutor, publishExam, see, signUp } from './journey.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev (docs/operations/local-dev.md)');

let stack: Stack;
let page: Page;

test.beforeAll(async () => {
  test.skip(!(await webIsUp()), 'needs pnpm dev: the student app does not answer on 127.0.0.1:3000');
  stack = localStack();
  await publishExam(stack);
});

test.afterAll(async () => {
  await stack?.end();
});

/** Courses → the seeded course → "Limits", answering its numeric exercise: the lesson is static, the exercise is graded by exams. */
async function lessonWithExercise(): Promise<void> {
  await page.goto('/en/courses');
  await page.locator(`a[href="/en/courses/${COURSE}"]`).click();
  await page.locator(`a[href="/en/courses/${COURSE}/lessons/${LESSON}"]`).click();
  await see(page.getByRole('heading', { level: 1, name: 'Limits' })).toBeVisible();
  const exercise = page.getByRole('region', { name: 'Exercise 1' });
  await exercise.getByLabel('Your answer').fill('7');
  await exercise.getByRole('button', { name: 'Check answer' }).click();
  await see(exercise.getByText('Correct · 1 / 1 points')).toBeVisible();
}

/** Exams → the e2e exam → one numeric answer → submit → a graded result. */
async function examToResult(): Promise<void> {
  await page.goto('/en/exams');
  await page.getByRole('listitem').filter({ hasText: EXAM_TITLE }).getByRole('button', { name: 'Start exam' }).click();
  await see(page).toHaveURL(/\/en\/exams\/[0-9A-Z]{26}$/);
  await page.getByLabel('Your answer').fill('7');
  await see(page.getByText('All answers saved')).toBeVisible();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Submit exam' }).click();
  await see(page).toHaveURL(/\/en\/exams\/[0-9A-Z]{26}\/result$/);
  await see(page.getByText('Score: 1 of 1')).toBeVisible();
  await see(page.getByText('Passed', { exact: true })).toBeVisible();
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
    test.fail(true, 'Bug (local dev): /auth/callback redirects to request.nextUrl.origin, which `next dev` reports as '
      + 'localhost:3000, so the session cookies set on 127.0.0.1 are not sent and the dashboard shows signed out');
    expect(landed).toBe(`${WEB_URL}/en/dashboard`);
  });

  test('lesson: the lesson renders and its exercise is graded', lessonWithExercise);

  test('tutor: the lesson opens the tutor on itself', async () => {
    await page.getByRole('link', { name: 'Ask the tutor about this lesson' }).click();
    await see(page).toHaveURL(new RegExp(`/en/tutor\\?contextType=lesson&contextId=${LESSON}&lessonVersion=\\d+$`));
    await see(page.getByLabel('Your question')).toBeVisible();
  });

  test('tutor: the tutor answers a question', () => {
    test.skip(true, 'Needs the AWS Bedrock account: the local stack has no Bedrock, and nothing runs this suite against dev yet (localStack refuses hosted URLs)');
  });

  test('exam: the student takes an exam and sees the graded result', examToResult);

  test('dashboard: the exercise and the exam make the lesson topic a strength', async () => {
    // Mastery of 0.7 or more makes a strength; one correct exercise alone stays below it.
    await expect
      .poll(async () => {
        await pump(stack);
        const dashboard = (await (await page.request.get('/api/adaptive/v1/dashboard')).json()) as { strengths: { topicId: string }[] };
        return dashboard.strengths.map((t) => t.topicId);
      }, SETTLE)
      .toEqual([LIMITS_TOPIC]);
    await page.goto('/en/dashboard');
    const strengths = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Strengths' }) });
    await see(strengths.getByRole('progressbar', { name: 'Topic 1' })).toBeVisible();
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

  test('lesson: the lesson renders and its exercise is graded', lessonWithExercise);

  test('exam: the student takes an exam and sees the graded result', examToResult);
});
