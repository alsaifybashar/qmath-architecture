import { expect, type Page } from '@playwright/test';
import { hasLocalStack, localStack, postInternal, SETTLE, WEB_URL, webIsUp, type Stack } from '../support/stack.js';
import { test } from '../support/test.js';
import { COURSE, LESSON, MIXED_EXAM_TITLE, NEXT_LESSON, publishExam, see, signUp } from './journey.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');

test.describe('question types: exercises and a mixed exam', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: Stack;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    test.skip(!(await webIsUp()), 'needs pnpm dev start: the student app does not answer on 127.0.0.1:3000');
    stack = localStack();
    await publishExam(stack);
    page = await browser.newPage({ baseURL: WEB_URL });
    // Every confirmation, wherever the exam asks for one: before the start, before the submit.
    page.on('dialog', (dialog) => void dialog.accept());
    await signUp(page, stack);
  });
  test.afterAll(async () => {
    await page?.close();
    await stack?.end();
  });

  const exercise = (n: number) => page.getByRole('region', { name: `Exercise ${n}`, exact: true });
  const check = (n: number) => exercise(n).getByRole('button', { name: 'Check answer' }).click();

  test('multiple choice: the right option is correct', async () => {
    await page.goto(`/en/courses/${COURSE}/lessons/${LESSON}`);
    await exercise(2).getByRole('radio', { name: '0', exact: true }).check();
    await check(2);
    await see(exercise(2).getByText('Correct · 1 / 1 points', { exact: true })).toBeVisible();
  });

  test('true/false: the wrong answer is not correct, and the solution says why at once', async () => {
    await page.goto(`/en/courses/${COURSE}/lessons/${NEXT_LESSON}`);
    await exercise(1).getByRole('radio', { name: 'True', exact: true }).check();
    await check(1);
    await see(exercise(1).getByText('Not correct · 0 / 1 points', { exact: true })).toBeVisible();
    await see(exercise(1).getByText('The power rule gives')).toBeVisible();
  });

  test('symbolic: an unreadable, a wrong and a right answer each get their own result, and a solution to open', async () => {
    const answer = async (text: string, result: string) => {
      await exercise(2).getByLabel('Your answer').fill(text);
      await check(2);
      await see(exercise(2).getByText(result, { exact: true })).toBeVisible();
      if (!result.startsWith('Correct')) {
        await expect(exercise(2).getByRole('heading', { name: 'Solution' })).toHaveCount(0);
        await exercise(2).getByRole('button', { name: 'Show the solution' }).click();
      }
      await see(exercise(2).getByText('The constant disappears')).toBeVisible();
    };
    await answer('2x =', 'Answer could not be read');
    await answer('x^2', 'Not correct · 0 / 1 points');
    // Another form than the key, 2*x.
    await answer('x + x', 'Correct · 1 / 1 points');
  });

  test('exam: every question type, in any order, is answered, graded and explained', async () => {
    await page.goto('/en/exams');
    await page.getByRole('listitem').filter({ hasText: MIXED_EXAM_TITLE }).getByRole('button', { name: 'Start exam' }).click();
    await see(page).toHaveURL(/\/en\/exams\/[0-9A-Z]{26}$/);
    // The order is random per attempt, so each question is found by its text.
    const question = (stem: string) => page.getByRole('region', { name: /^Question \d of 4$/ }).filter({ hasText: stem });
    await see(page.getByRole('region', { name: /^Question \d of 4$/ })).toHaveCount(4);
    await question('What is').getByRole('radio', { name: '0', exact: true }).check();
    await question('True or false').getByRole('radio', { name: 'True', exact: true }).check();
    await question('Compute').getByLabel('Your answer').fill('7');
    await question('Differentiate').getByLabel('Your answer').fill('2x');
    await see(page.getByText('All answers saved')).toBeVisible();
    await page.getByRole('button', { name: 'Submit exam' }).click();
    await see(page).toHaveURL(/\/en\/exams\/[0-9A-Z]{26}\/result$/);

    // The symbolic answer is graded from the queue, by the job pg_cron calls every 30 s.
    await expect(async () => {
      expect((await postInternal(stack, 'jobs', 'exams-symbolic')).status).toBe(200);
      await expect(page.getByText('Score: 3 of 4')).toBeVisible();
    }).toPass(SETTLE);
    await see(page.getByText('Passed', { exact: true })).toBeVisible();
    await see(page.getByText('Some answers are still being graded.')).toHaveCount(0);

    await page.getByRole('button', { name: 'Show solutions' }).click();
    const result = (stem: string) => page.getByRole('listitem').filter({ hasText: stem });
    for (const [stem, points, solution] of [
      ['What is', '1 / 1', 'so the limit is its value at'],
      ['True or false', '0 / 1', 'The power rule gives'],
      ['Compute', '1 / 1', 'is continuous, so substitute'],
      ['Differentiate', '1 / 1', 'The constant disappears'],
    ] as const) {
      await see(result(stem)).toContainText(`Graded · ${points} points`);
      await see(result(stem)).toContainText(solution);
    }
  });
});
