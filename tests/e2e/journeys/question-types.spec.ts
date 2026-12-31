import AxeBuilder from '@axe-core/playwright';
import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { MATRIX_EXAM_TITLE, publishMatrixQuestions } from '../support/matrix.js';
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

/** The words of the page and of the two questions (support/matrix.ts). */
const WORDS = {
  en: {
    vector: 'Write the vector', matrix: 'Write the transpose', box: (row: number, column: number) => `Row ${row}, column ${column}`, check: 'Check answer',
    missing: 'Fill in every box. Row 3, column 1 is empty.', notSaved: 'Saved when every box is filled. Row 3, column 1 is empty.', notYet: 'Some answers are not saved yet', typical: 'This vector points the other way.',
    right: 'Correct · 1 / 1 points', solution: 'Solution', start: 'Start exam', saved: 'All answers saved', submit: 'Submit exam', score: 'Score: 1 of 2', solutions: 'Show solutions',
  },
  sv: {
    vector: 'Skriv vektorn', matrix: 'Skriv transponatet', box: (row: number, column: number) => `Rad ${row}, kolumn ${column}`, check: 'Kontrollera svaret',
    missing: 'Fyll i alla rutor. Rad 3, kolumn 1 är tom.', notSaved: 'Sparas när alla rutor är ifyllda. Rad 3, kolumn 1 är tom.', notYet: 'Vissa svar är inte sparade än', typical: 'Den här vektorn pekar åt andra hållet.',
    right: 'Rätt · 1 / 1 poäng', solution: 'Lösning', start: 'Starta provet', saved: 'Alla svar sparade', submit: 'Lämna in provet', score: 'Poäng: 1 av 2', solutions: 'Visa lösningar',
  },
};

test.describe('vectors and matrices, box by box', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: Stack;
  let page: Page;
  let phone: BrowserContext;

  test.beforeAll(async ({ browser }) => {
    test.skip(!(await webIsUp()), 'needs pnpm dev start: the student app does not answer on 127.0.0.1:3000');
    stack = localStack();
    await publishMatrixQuestions(stack);
    page = await browser.newPage({ baseURL: WEB_URL });
    page.on('dialog', (dialog) => void dialog.accept());
    await signUp(page, stack);
    phone = await browser.newContext({ baseURL: WEB_URL, viewport: { width: 390, height: 800 }, hasTouch: true, storageState: await page.context().storageState() });
  });
  test.afterAll(async () => {
    await phone?.close();
    await page?.close();
    await stack?.end();
  });

  const boxes = (question: Locator) => question.getByRole('textbox');
  const expectBoxes = async (question: Locator, values: string[]) => {
    await see(boxes(question)).toHaveCount(values.length);
    for (const [i, value] of values.entries()) await see(boxes(question).nth(i)).toHaveValue(value);
  };

  /** Types over what stands in the boxes, from the first on: with Tab between them, or by touch. */
  async function fill(on: Page, question: Locator, values: string[], touch: boolean): Promise<void> {
    if (!touch) await boxes(question).first().focus();
    for (const [i, value] of values.entries()) {
      if (touch) await boxes(question).nth(i).tap();
      else if (i > 0) await on.keyboard.press('Tab');
      await expect(boxes(question).nth(i)).toBeFocused();
      await on.keyboard.press('ControlOrMeta+A');
      await on.keyboard.type(value);
    }
  }

  async function noFaults(on: Page): Promise<void> {
    // The names of the maths buttons are a known fault (accessibility.spec.ts).
    const { violations } = await new AxeBuilder({ page: on }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).disableRules(['label-content-name-mismatch']).analyze();
    expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
    expect(await on.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(on.viewportSize()?.width ?? 0);
  }

  for (const [how, locale, touch] of [['by keyboard, in English', 'en', false], ['by touch at 390 px, in Swedish', 'sv', true]] as const) {
    const w = WORDS[locale];
    /** A page of the phone for the touch test. `page` has no touch, and axe needs a context of its own. */
    const open = async () => {
      if (!touch) return page;
      const opened = await phone.newPage();
      opened.on('dialog', (dialog) => void dialog.accept());
      return opened;
    };

    test(`in a lesson, ${how}`, async () => {
      const on = await open();
      await on.goto(`/${locale}/courses/${COURSE}/lessons/${NEXT_LESSON}`);
      const exercise = (text: string) => on.locator('.qm-exercise').filter({ hasText: text });
      const vector = exercise(w.vector);
      const checkIt = async (question: Locator) => {
        if (touch) await question.getByRole('button', { name: w.check }).tap();
        else {
          // In every box but the last, Enter goes on to the next.
          await boxes(question).nth((await boxes(question).count()) - 2).focus();
          await on.keyboard.press('Enter');
          await expect(boxes(question).last()).toBeFocused();
          await on.keyboard.press('Enter');
        }
      };
      await see(vector.getByRole('textbox', { name: w.box(3, 1), exact: true })).toBeVisible();

      await fill(on, vector, ['-1', '-2'], touch);
      await checkIt(vector);
      await see(vector.getByRole('alert')).toContainText(w.missing);
      await fill(on, vector, ['-1', '-2', '1'], touch);
      // On this device only once the page knows who the student is.
      await see.poll(() => on.evaluate(() => JSON.stringify(localStorage))).toContain('-1|-2|1');
      await on.reload();
      await expectBoxes(vector, ['-1', '-2', '1']);

      await checkIt(vector);
      await see(vector.getByText(w.typical)).toHaveCount(1);
      await expect(vector.getByRole('heading', { name: w.solution })).toHaveCount(0);
      await fill(on, vector, ['1', '2', '-1'], touch);
      await checkIt(vector);
      await see(vector.getByText(w.right, { exact: true })).toBeVisible();

      const matrix = exercise(w.matrix);
      await fill(on, matrix, ['1/2', '2', '3', '4'], touch);
      // From the edge of the text an arrow key goes to the next box, and inside it only the cursor moves.
      await on.keyboard.press('ArrowUp');
      await expect(matrix.getByRole('textbox', { name: w.box(1, 2), exact: true })).toBeFocused();
      await on.keyboard.press('ArrowLeft');
      await expect(matrix.getByRole('textbox', { name: w.box(1, 2), exact: true })).toBeFocused();
      await on.keyboard.press('ArrowLeft');
      await expect(matrix.getByRole('textbox', { name: w.box(1, 1), exact: true })).toBeFocused();
      await expect(matrix.locator('.qm-exam-read mtr')).toHaveCount(2);
      if (touch) await noFaults(on);
      // The result of the test before can be on the page still, so the answer of the server counts.
      const graded = on.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/attempts'));
      await checkIt(matrix);
      expect(await (await graded).json()).toMatchObject({ correct: true });
      await see(matrix.getByText(w.right, { exact: true })).toBeVisible();
      if (touch) await on.close();
    });

    test(`in an exam and its review, ${how}`, async () => {
      const on = await open();
      await on.goto(`/${locale}/exams`);
      await on.getByRole('listitem').filter({ hasText: MATRIX_EXAM_TITLE[locale] }).getByRole('button', { name: w.start }).click();
      await see(on).toHaveURL(/\/exams\/[0-9A-Z]{26}$/);
      const question = (text: string) => on.locator('.qm-exam-questions section').filter({ hasText: text });
      await see(boxes(question(w.vector))).toHaveCount(3);

      await fill(on, question(w.vector), ['-1', '-2'], touch);
      await see(question(w.vector)).toContainText(w.notSaved);
      await see(on.getByText(w.notYet)).toBeVisible();
      // In an exam Enter never asks to hand it in: the dialog would be accepted, and the exam closed.
      await boxes(question(w.vector)).last().focus();
      await on.keyboard.press('Enter');
      await expect(boxes(question(w.vector)).last()).toBeFocused();
      await fill(on, question(w.vector), ['-1', '-2', '1'], touch);
      await fill(on, question(w.matrix), ['1/2', '2', '3', '4'], touch);
      if (touch) await noFaults(on);
      await see(on.getByText(w.saved)).toBeVisible();
      await on.reload();
      await expectBoxes(question(w.vector), ['-1', '-2', '1']);
      await expectBoxes(question(w.matrix), ['1/2', '2', '3', '4']);
      await on.getByRole('button', { name: w.submit }).click();
      await see(on).toHaveURL(/\/result$/);

      await expect(async () => {
        expect((await postInternal(stack, 'jobs', 'exams-symbolic')).status).toBe(200);
        await expect(on.getByText(w.score)).toBeVisible();
      }).toPass(SETTLE);
      await on.getByRole('button', { name: w.solutions }).click();
      const result = (text: string) => on.getByRole('listitem').filter({ hasText: text });
      await see(result(w.vector).locator('.qm-exam-chosen mtr')).toHaveCount(3);
      await see(result(w.vector)).toContainText(w.typical);
      await see(result(w.matrix).locator('.qm-exam-chosen mtr')).toHaveCount(2);
      if (touch) {
        await noFaults(on);
        await on.close();
      }
    });
  }
});
