import { expect, type Locator, type Page } from '@playwright/test';
import { hasLocalStack, localStack, WEB_URL, webIsUp, type Stack } from '../support/stack.js';
import { test } from '../support/test.js';
import { COURSE, NEXT_LESSON, publishRandomExam, publishRandomExercise, RANDOM_EXAM_TITLE, see, signUp } from './journey.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');

/** The right answer to the numbers that `question` shows, read as a student reads them. */
async function answerTo(question: Locator): Promise<number> {
  await expect(question).not.toContainText('{{');
  // KaTeX writes a minus sign (U+2212) and puts a negative number in brackets.
  const shown = (await question.locator('.katex-html').first().innerText()).replace(/\s|\u200b/g, '').replace(/\u2212/g, '-');
  const [, a, b] = /^(\d+)\u22c5\(?(-?\d+)\)?\+1$/.exec(shown) ?? [];
  expect(a, `numbers in "${shown}"`).toBeDefined();
  return Number(a) * Number(b) + 1;
}

test.describe('a question with random numbers', () => {
  let stack: Stack;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    test.skip(!(await webIsUp()), 'needs pnpm dev start: the student app does not answer on 127.0.0.1:3000');
    stack = localStack();
    await publishRandomExam(stack);
    await publishRandomExercise(stack);
    page = await browser.newPage({ baseURL: WEB_URL });
    page.on('dialog', (dialog) => void dialog.accept());
    await signUp(page, stack);
  });
  test.afterAll(async () => {
    await page?.close();
    await stack?.end();
  });

  /** Starts the exam and returns the right answer to the numbers it shows, read as a student reads them. */
  async function start(): Promise<number> {
    await page.goto('/en/exams');
    await page.getByRole('listitem').filter({ hasText: RANDOM_EXAM_TITLE }).getByRole('button', { name: 'Start exam' }).click();
    await see(page).toHaveURL(/\/en\/exams\/[0-9A-Z]{26}$/);
    const question = page.getByRole('region', { name: 'Question 1 of 1' });
    await see(question).toContainText('Compute');
    return answerTo(question);
  }

  async function submit(answer: number, score: string, solution: number): Promise<void> {
    await page.getByLabel('Your answer').fill(String(answer));
    await see(page.getByText('All answers saved')).toBeVisible();
    await page.getByRole('button', { name: 'Submit exam' }).click();
    await see(page).toHaveURL(/\/en\/exams\/[0-9A-Z]{26}\/result$/);
    await see(page.getByText(score)).toBeVisible();
    await page.getByRole('button', { name: 'Show solutions' }).click();
    await see(page.getByText('The answer is').locator('.katex-html')).toHaveText(new RegExp(`^\\(?${String(solution).replace('-', '[-\u2212]')}\\)?$`));
  }

  test('in an exam: each attempt is graded against the numbers it showed', async () => {
    const first = await start();
    await submit(first, 'Score: 1 of 1', first);

    let second = await start();
    // The same numbers, or others with the same answer, prove nothing: such a draw is handed in and another one taken.
    for (let i = 0; i < 3 && second === first; i++) {
      await submit(second, 'Score: 1 of 1', second);
      second = await start();
    }
    expect(second).not.toBe(first);
    await submit(first, 'Score: 0 of 1', second);
  });

  test('in an exercise: a wrong answer keeps the numbers, and one press gives new ones, by keyboard at 320 px', async () => {
    await page.setViewportSize({ width: 320, height: 640 });
    const words = {
      en: { answer: 'Your answer', wrong: 'Not correct · 0 / 1 points', right: 'Correct · 1 / 1 points', more: 'New numbers' },
      sv: { answer: 'Ditt svar', wrong: 'Inte rätt · 0 / 1 poäng', right: 'Rätt · 1 / 1 poäng', more: 'Nya tal' },
    };
    for (const locale of ['en', 'sv'] as const) {
      const w = words[locale];
      await page.goto(`/${locale}/courses/${COURSE}/lessons/${NEXT_LESSON}`);
      const exercise = page.locator('.qm-exercise').last();
      const question = exercise.locator('.qm-exercise-text');
      await see(question).toContainText(locale === 'en' ? 'Compute' : 'Beräkna');
      const answer = async (value: number, result: string) => {
        await exercise.getByLabel(w.answer).fill(String(value));
        await page.keyboard.press('Enter');
        await see(exercise.getByText(result, { exact: true })).toBeVisible();
      };
      const first = await answerTo(question);
      await answer(first + 1, w.wrong);
      expect(await answerTo(question)).toBe(first);
      await answer(first, w.right);

      const before = await question.innerText();
      await exercise.getByRole('button', { name: w.more }).focus();
      await page.keyboard.press('Enter');
      await see(question).toBeFocused();
      expect(await question.innerText()).not.toBe(before);
      await expect(exercise.getByLabel(w.answer)).toHaveValue('');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      await answer(await answerTo(question), w.right);
    }
  });
});
