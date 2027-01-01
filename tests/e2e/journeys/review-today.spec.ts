import { expect, type Page } from '@playwright/test';
import { hasLocalStack, localStack, postInternal, pump, SETTLE, WEB_URL, webIsUp, type Stack } from '../support/stack.js';
import { test } from '../support/test.js';
import { COURSE, COURSE_TITLE, exerciseInSet, lessonWithExercise, LIMITS_TOPIC, openMore, see, signUp } from './journey.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');

/** The seeded exercises on limits: the numeric one of `lessonWithExercise`, and a multiple-choice one (answer 0). */
const EXERCISES = ['01JDEVSEEDEXERC1SE10000000', '01JDEVSEEDEXERC1SE20000000'];

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 720 };

// The clock is never faked: the student's practice moves back in time instead. A topic answered right waits at least a
// day, and here 5 days or more, so a run over midnight gives the same result.
test.describe('review today: a practised topic returns when it is due', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: Stack;
  let page: Page;
  let userId = '';

  /** On the dashboard, behind "Statistics, topics and habits" while the student has few answers. */
  const start = () => page.getByRole('link', { name: 'Start the review' }).first();
  const seeReview = () =>
    // The page gives up on the exercises of a due topic after 5 s, so a slow runner may need another load.
    expect(async () => {
      expect(await (await page.request.get('/api/adaptive/v1/insights')).json()).toMatchObject({ reviewToday: [{ topicId: LIMITS_TOPIC }] });
      await page.goto('/en/dashboard');
      await openMore(page);
      await expect(start()).toBeVisible({ timeout: 15_000 });
    }).toPass(SETTLE);
  /** Waits until adaptive has stored `dates` dates of practice on limits, all answered right. */
  const practised = (dates: number) =>
    expect(async () => {
      await pump(stack, ['adaptive']);
      expect(await stack.sql('select topic_id, failed from adaptive.practice_days where user_id = $1', [userId])).toEqual(
        Array.from({ length: dates }, () => ({ topic_id: LIMITS_TOPIC, failed: false })),
      );
    }).toPass(SETTLE);
  /** The page shows the review some time after the rest, so the answer it comes from is checked too. */
  const seeNoReview = async () => {
    const answer = page.waitForResponse((res) => res.url().endsWith('/api/adaptive/v1/insights'));
    await page.goto('/en/dashboard');
    expect(await (await answer).json()).toMatchObject({ reviewToday: [] });
    await openMore(page);
    await see(page.getByRole('region', { name: 'What you unlock' })).toBeVisible();
    await see(page.getByRole('link', { name: 'Start the review' })).toHaveCount(0);
  };

  test.beforeAll(async ({ browser }) => {
    test.skip(!(await webIsUp()), 'needs pnpm dev start: the student app does not answer on 127.0.0.1:3000');
    stack = localStack();
    // Exams grades the exercises, and adaptive needs their topic.
    await expect(async () => {
      await postInternal(stack, 'jobs', 'content-publish');
      await pump(stack, ['exams', 'adaptive']);
      for (const table of ['exams.question_bank', 'adaptive.topic_items']) {
        expect(await stack.sql(`select 1 from ${table} where item_id = any ($1) and unpublished_at is null`, [EXERCISES])).toHaveLength(EXERCISES.length);
      }
    }).toPass(SETTLE);
    page = await browser.newPage({ baseURL: WEB_URL });
    await signUp(page, stack);
    userId = ((await (await page.request.get('/api/profile/v1/me')).json()) as { userId: string }).userId;
  });
  test.afterAll(async () => {
    await page?.close();
    await stack?.end();
  });

  test('on the day of a right answer the island page shows no review', async () => {
    await page.goto('/en/courses');
    await lessonWithExercise(page);
    await practised(1);
    await seeNoReview();
  });

  test('30 days later the topic is due, and practice on it is open', async () => {
    await stack.sql('update adaptive.practice_days set day = day - 30 where user_id = $1', [userId]);
    await seeReview();
    await page.setViewportSize(PHONE);
    await page.goto(`/en/practice/${COURSE}/${LIMITS_TOPIC}`);
    await see(page.getByRole('heading', { name: `${COURSE_TITLE}: Limits` })).toBeVisible();
    await see(page.getByRole('link', { name: 'Back to the course' })).toHaveAttribute('href', `/en/courses/${COURSE}`);
    await see(page.getByRole('button', { name: 'Check answer' })).toBeInViewport({ ratio: 1 });
  });

  test('a right answer in practice takes the topic off the island page', async () => {
    const exercise = await exerciseInSet(page, 'What is');
    await exercise.getByRole('radio', { name: '0', exact: true }).check();
    await exercise.getByRole('button', { name: 'Check answer' }).click();
    await see(exercise.getByText('Correct · 1 / 1 points', { exact: true })).toBeVisible();
    await practised(2);
    await page.setViewportSize(DESKTOP);
    await seeNoReview();
  });

  test('due again, the review is one set, says how it went, and takes the topic off the island page', async () => {
    // The two dates of practice are 30 days apart, so the topic returns at most 37 days after the last one.
    await stack.sql('update adaptive.practice_days set day = day - 90 where user_id = $1', [userId]);
    await seeReview();
    await start().click();
    await see(page).toHaveURL(/\/en\/practice\/review$/);
    await page.setViewportSize(PHONE);
    await see(page.getByRole('link', { name: 'Back to the dashboard' })).toHaveAttribute('href', '/en/dashboard');
    await see(page.getByRole('button', { name: 'Check answer' })).toBeInViewport({ ratio: 1 });

    await see(page.getByText(`0 of ${EXERCISES.length} answered`, { exact: true })).toBeVisible();
    // The order is random, and no topic is named before the answer.
    const link = page.getByRole('main').getByRole('link', { name: 'Limits', exact: true });
    await expect(link).toHaveCount(0);
    const choice = await exerciseInSet(page, 'What is');
    await choice.getByRole('radio', { name: '0', exact: true }).check();
    await choice.getByRole('button', { name: 'Check answer' }).click();
    await see(choice.getByText('Correct · 1 / 1 points', { exact: true })).toBeVisible();
    await see(link).toHaveCount(1);
    const number = await exerciseInSet(page, 'Compute');
    await number.getByLabel('Your answer').fill('7');
    await number.getByRole('button', { name: 'Check answer' }).click();
    await page.getByRole('button', { name: 'See the result' }).click();
    await see(page.getByRole('region', { name: 'Your result' })).toContainText('2 of 2 right.');

    // Two answers around midnight are two dates, so the API is asked instead of the table.
    await expect(async () => {
      await pump(stack, ['adaptive']);
      expect(await (await page.request.get('/api/adaptive/v1/dashboard')).json()).toMatchObject({ reviewToday: [] });
    }).toPass(SETTLE);
    await page.getByRole('button', { name: 'Look for more to review' }).click();
    await see(page.getByText('There is nothing to review right now.')).toBeVisible();
    await see(page.getByRole('link', { name: 'Go to the dashboard' })).toHaveAttribute('href', '/en/dashboard');
    await page.setViewportSize(DESKTOP);
    await seeNoReview();
  });

  test('my mistakes stand side by side on a wide screen and one below the other on a phone, in the order of Tab', async () => {
    await page.goto(`/en/practice/${COURSE}/${LIMITS_TOPIC}`);
    await page.getByRole('button', { name: 'New set' }).click();
    const choice = await exerciseInSet(page, 'What is');
    await choice.getByRole('radio', { name: '1', exact: true }).check();
    await choice.getByRole('button', { name: 'Check answer' }).click();
    await see(choice.getByText('Not correct · 0 / 1 points', { exact: true })).toBeVisible();
    const number = await exerciseInSet(page, 'Compute');
    await number.getByLabel('Your answer').fill('1');
    await number.getByRole('button', { name: 'Check answer' }).click();
    await see(number.getByText('Not correct · 0 / 1 points', { exact: true })).toBeVisible();

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/en/mistakes');
    const cards = page.locator('#qm-content section.qm-exercise');
    await see(cards).toHaveCount(EXERCISES.length);
    const boxes = () =>
      Promise.all(
        [0, 1].map(async (i) => (await cards.nth(i).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 }),
      );
    const [left, right] = await boxes();
    if (!left || !right) throw new Error('two exercises');
    expect(right.y).toBe(left.y);
    expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
    // "Check answer" takes the focus only once there is something to check. The order of the two is not fixed.
    const top = cards.nth(0);
    if ((await top.getByRole('radio').count()) > 0) await top.getByRole('radio', { name: '1', exact: true }).check();
    else await top.getByLabel('Your answer').fill('1');
    await top.getByRole('button', { name: 'Check answer' }).focus();
    await see(top.getByRole('button', { name: 'Check answer' })).toBeFocused();
    await page.keyboard.press('Tab');
    await see(cards.nth(1).locator(':focus')).toHaveCount(1);

    await page.setViewportSize(PHONE);
    const [first, second] = await boxes();
    if (!first || !second) throw new Error('two exercises');
    expect(second.x).toBe(first.x);
    expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);
  });
});
