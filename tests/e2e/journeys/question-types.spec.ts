import AxeBuilder from '@axe-core/playwright';
import { expect, type BrowserContext, type Dialog, type Locator, type Page, type Response } from '@playwright/test';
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

test.describe('the visual editor, as a choice beside the text field', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: Stack;
  let page: Page;
  let phone: BrowserContext;

  const TEXT = {
    en: { open: 'Open the visual editor', close: 'Type as text', answer: 'Your answer', failed: 'The visual editor could not be loaded.', check: 'Check answer', right: 'Correct · 1 / 1 points', differentiate: 'Differentiate', exam: MIXED_EXAM_TITLE, start: 'Start exam', saved: 'All answers saved', submit: 'Submit exam', solutions: 'Show solutions', score: 'Score: 1 of 4', graded: 'Graded · 1 / 1 points' },
    sv: { open: 'Öppna den visuella redigeraren', close: 'Skriv som text', answer: 'Ditt svar', failed: 'Den visuella redigeraren kunde inte laddas.', check: 'Kontrollera svaret', right: 'Rätt · 1 / 1 poäng', differentiate: 'Derivera', exam: 'Alla frågetyper (e2e)', start: 'Starta provet', saved: 'Alla svar sparade', submit: 'Lämna in provet', solutions: 'Visa lösningar', score: 'Poäng: 1 av 4', graded: 'Rättad · 1 / 1 poäng' },
  };

  test.beforeAll(async ({ browser }) => {
    test.skip(!(await webIsUp()), 'needs pnpm dev start: the student app does not answer on 127.0.0.1:3000');
    stack = localStack();
    await publishExam(stack);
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

  // Each test starts as a student who has not chosen it. The phone has a storage of its own.
  test.beforeEach(() => page.evaluate(() => localStorage.removeItem('qm:visual-editor')));

  const editor = (question: Locator) => question.locator('math-field');
  const keyboard = (on: Page) => on.locator('.ML__keyboard');
  const symbolic = (on: Page, w: (typeof TEXT)['en']) => on.locator('.qm-exercise').filter({ hasText: w.differentiate });

  /** 2x as a fraction with a root, 4x/√4: with the keys on the screen, or typed. */
  async function build(on: Page, question: Locator, touch: boolean): Promise<void> {
    if (!touch) return on.keyboard.type('4x/sqrt4');
    await editor(question).tap();
    for (const name of ['4', 'x', 'Bråk', 'Kvadratroten ur', '4']) await keyboard(on).locator('.MLK__layer.is-visible').getByRole('button', { name, exact: true }).tap();
  }

  /** The whole of `it` is between what covers the top of the page and the keyboard. */
  async function expectClear(on: Page, it: Locator): Promise<void> {
    await expect(async () => {
      const [box, keys, bar] = [await it.boundingBox(), await keyboard(on).locator('.MLK__plate').boundingBox({ timeout: 1_000 }), await on.locator('.qm-exam-bar').boundingBox({ timeout: 1_000 }).catch(() => null)];
      expect(box?.y).toBeGreaterThanOrEqual((bar?.y ?? 0) + (bar?.height ?? 0));
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(keys?.y ?? 0);
    }).toPass({ timeout: 15_000 });
  }

  for (const [how, locale, touch] of [['by keyboard, in English', 'en', false], ['by touch at 390 px, in Swedish', 'sv', true]] as const) {
    const w = TEXT[locale];
    const open = async () => {
      if (!touch) return page;
      const opened = await phone.newPage();
      opened.on('dialog', (dialog) => void dialog.accept());
      return opened;
    };
    const press = (button: Locator) => (touch ? button.tap() : button.click());

    test(`is loaded only when it is chosen, is kept, and gives a right answer in a lesson, ${how}`, async () => {
      const on = await open();
      const scripts: Response[] = [];
      const elsewhere: string[] = [];
      on.on('response', (response) => {
        const { hostname } = new URL(response.url());
        if (response.request().resourceType() === 'script') scripts.push(response);
        // The local stack is on this machine too.
        if (hostname !== '127.0.0.1' && hostname !== 'localhost') elsewhere.push(response.url());
      });
      /** How many of the scripts so far hold MathLive. */
      const libraries = async () => (await Promise.all(scripts.splice(0).map((script) => script.text()))).filter((code) => code.includes('MLK__variant-panel')).length;

      await on.goto(`/${locale}/courses/${COURSE}/lessons/${NEXT_LESSON}`);
      const question = symbolic(on, w);
      await see(question.getByRole('button', { name: w.open })).toBeVisible();
      await on.waitForLoadState('networkidle');
      expect(scripts.length).toBeGreaterThan(0);
      expect(await libraries()).toBe(0);
      await press(question.getByRole('button', { name: w.open }));
      await expect(editor(question)).toBeFocused();
      expect(await libraries()).toBe(1);

      await build(on, question, touch);
      if (touch) {
        await expectClear(on, editor(question));
        await expectClear(on, question.getByRole('button', { name: w.check }));
      }
      await see.poll(() => on.evaluate(() => JSON.stringify(localStorage))).toContain('4*x/sqrt(4)');
      await on.reload();
      await see(editor(question)).toHaveJSProperty('value', '\\frac{4 x}{\\sqrt{4}}');

      // The result of the test before can be on the page still, so the answer of the server counts.
      const graded = on.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/attempts'));
      if (touch) {
        await editor(question).tap();
        await see(keyboard(on)).toBeVisible();
        await question.getByRole('button', { name: w.check }).tap();
      } else {
        await editor(question).focus();
        await on.keyboard.press('Enter');
      }
      expect(await (await graded).json()).toMatchObject({ correct: true });
      await see(question.getByText(w.right, { exact: true })).toBeVisible();
      // It does not stay over the result.
      await expect(keyboard(on)).toHaveCount(0);

      await press(question.getByRole('button', { name: w.close }));
      await expect(question.getByLabel(w.answer)).toHaveValue('4*x/sqrt(4)');
      scripts.length = 0;
      await on.reload();
      await see(question.getByRole('button', { name: w.open })).toBeVisible();
      await on.waitForLoadState('networkidle');
      await expect(editor(question)).toHaveCount(0);
      expect(await libraries()).toBe(0);
      expect(elsewhere, 'no other site is asked').toEqual([]);
      if (touch) await on.close();
    });

    test(`is saved, kept and graded in an exam, ${how}`, async () => {
      const on = await open();
      await on.goto(`/${locale}/exams`);
      await on.getByRole('listitem').filter({ hasText: w.exam }).getByRole('button', { name: w.start }).click();
      await see(on).toHaveURL(/\/exams\/[0-9A-Z]{26}$/);
      const question = on.locator('.qm-exam-questions section').filter({ hasText: w.differentiate });
      await press(question.getByRole('button', { name: w.open }));
      await expect(editor(question)).toBeFocused();
      await build(on, question, touch);
      if (touch) await expectClear(on, editor(question));
      await see(on.getByText(w.saved)).toBeVisible();
      // In an exam Enter does nothing: it does not ask to hand it in.
      const asked: string[] = [];
      const note = (dialog: Dialog) => void asked.push(dialog.message());
      on.on('dialog', note);
      await editor(question).focus();
      await on.keyboard.press('Enter');
      await expect(editor(question)).toBeFocused();
      expect(asked).toEqual([]);
      on.off('dialog', note);
      await on.reload();
      await see(editor(question)).toHaveJSProperty('value', '\\frac{4 x}{\\sqrt{4}}');
      await on.getByRole('button', { name: w.submit }).click();
      await see(on).toHaveURL(/\/result$/);
      await expect(async () => {
        expect((await postInternal(stack, 'jobs', 'exams-symbolic')).status).toBe(200);
        await expect(on.getByText(w.score)).toBeVisible();
      }).toPass(SETTLE);
      await on.getByRole('button', { name: w.solutions }).click();
      await see(on.getByRole('listitem').filter({ hasText: w.differentiate })).toContainText(w.graded);
      if (touch) await on.close();
    });
  }

  test('keeps what is typed key by key', async () => {
    const w = TEXT.en;
    await page.goto(`/en/courses/${COURSE}/lessons/${NEXT_LESSON}`);
    const question = symbolic(page, w);
    await question.getByRole('button', { name: w.open }).click();
    const field = editor(question);
    await expect(field).toBeFocused();
    await expect(question.getByText('sqrt(2)')).toHaveCount(0);
    for (const [keys, value] of [
      ['x^10', 'x^{10}'],
      ['|x|', '\\left|x\\right|'],
      ['asin(x)', '\\arcsin\\left(x\\right)'],
      ['acos(x)', '\\arccos\\left(x\\right)'],
      ['atan(x)', '\\arctan\\left(x\\right)'],
      // A space leads out of a power, and not out of a bracket.
      ['2(x + 1)', '2\\left(x+1\\right)'],
      ['x^2 + 1', 'x^2+1'],
    ] as const) {
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.press('Backspace');
      for (const key of keys) await page.keyboard.press(key === ' ' ? 'Space' : key);
      await expect(field).toHaveJSProperty('value', value);
    }
    // What the focused element inside it tells a screen reader.
    await expect(field.getByRole('textbox')).toHaveAttribute('aria-description', /Read as/);
    await expect(field.getByRole('textbox')).toHaveAttribute('aria-invalid', 'false');

    // The first change to an answer that was there can be undone.
    await see.poll(() => page.evaluate(() => JSON.stringify(localStorage))).toContain('x^2+1');
    await page.reload();
    const shown = () => field.evaluate((element) => (element as HTMLElement & { value: string }).value.replace(/[{}\s]/g, ''));
    await see.poll(shown).toBe('x^2+1');
    await field.focus();
    await page.keyboard.press('End');
    await page.keyboard.type('7');
    await expect.poll(shown).toBe('x^2+17');
    await page.keyboard.press('ControlOrMeta+Z');
    await expect.poll(shown).toBe('x^2+1');
  });

  test('hides its keyboard with its button, and does not pull back a student who scrolled away', async () => {
    const w = TEXT.sv;
    const on = await phone.newPage();
    await on.goto(`/sv/courses/${COURSE}/lessons/${NEXT_LESSON}`);
    const question = symbolic(on, w);
    await see(question.getByRole('button', { name: /Öppna den visuella|Skriv som text/ })).toBeVisible();
    await on.evaluate(() => localStorage.removeItem('qm:visual-editor'));
    await on.reload();
    await question.getByRole('button', { name: w.open }).tap();
    // Room to scroll away, however short the lesson is.
    await question.evaluate((section) => {
      const room = document.createElement('div');
      room.style.height = '1500px';
      section.before(room);
    });
    const field = editor(question);
    const toggle = field.getByRole('button');
    const plate = keyboard(on).locator('.MLK__plate');
    await expect(plate).toBeVisible();
    for (const open of [() => toggle.tap(), () => field.tap({ position: { x: 40, y: 30 } })]) {
      await toggle.tap();
      // MathLive would open it again after 300 ms.
      await on.waitForTimeout(600);
      await expect(plate).toHaveCount(0);
      await expect(field).toBeFocused();
      await open();
      await expect(plate).toBeVisible();
      await on.waitForTimeout(600);
      await expect(plate).toBeVisible();
    }

    // The question gets longer: in view it moves clear of the keyboard, and not after the student left it.
    const grow = () =>
      question.locator('form').evaluate(async (form) => {
        const more = document.createElement('div');
        more.style.height = '40px';
        form.append(more);
        await new Promise((resolve) => setTimeout(resolve, 300));
        return [window.scrollY, form.getBoundingClientRect().bottom] as const;
      });
    const [, bottom] = await grow();
    expect(bottom).toBeLessThanOrEqual((await plate.boundingBox())?.y ?? 0);
    const away = await on.evaluate(() => {
      window.scrollTo(0, 0);
      return window.scrollY;
    });
    await expect(field).not.toBeInViewport();
    expect((await grow())[0]).toBe(away);

    // A box of a matrix opens it again too: it is a plain field until the tap.
    await toggle.tap();
    await expect(plate).toHaveCount(0);
    await on.locator('.qm-exercise').filter({ hasText: WORDS.sv.vector }).getByRole('textbox', { name: WORDS.sv.box(2, 1), exact: true }).tap();
    await expect(plate).toBeVisible();
    await on.close();
  });

  test('has a point for a decimal in ln, on the Swedish keys', async () => {
    const on = await phone.newPage();
    await on.goto(`/sv/courses/${COURSE}/lessons/${NEXT_LESSON}`);
    const question = symbolic(on, TEXT.sv);
    await see(question.getByRole('button', { name: /Öppna den visuella|Skriv som text/ })).toBeVisible();
    await on.evaluate(() => localStorage.removeItem('qm:visual-editor'));
    await on.reload();
    await question.getByRole('button', { name: TEXT.sv.open }).tap();
    await expect(editor(question)).toBeFocused();
    await on.keyboard.press('ControlOrMeta+A');
    await on.keyboard.press('Backspace');
    const tap = (name: string) => keyboard(on).locator('.MLK__layer.is-visible').getByText(name, { exact: true }).first().tap();
    for (const name of ['sin', 'ln', '123', '2', 'sin', '.', '123', '5']) await tap(name);
    await see.poll(() => on.evaluate(() => JSON.stringify(localStorage))).toContain('ln(2.5)');
    await on.close();
  });

  test('is locked when it finishes loading after the time is up', async () => {
    const w = TEXT.en;
    await page.goto(`/en/courses/${COURSE}/lessons/${NEXT_LESSON}`);
    const question = symbolic(page, w);
    await see(question.getByRole('button', { name: w.open })).toBeVisible();
    // The lock of the exam page is a disabled fieldset around the questions. Here one stands around the exercise.
    await question.evaluate((section) => {
      const lock = document.createElement('fieldset');
      section.replaceWith(lock);
      lock.append(section);
    });
    await page.waitForLoadState('networkidle');
    let come = () => {};
    const locked = new Promise<void>((resolve) => (come = resolve));
    await page.route('**/_next/static/**', async (route) => {
      await locked;
      await route.continue();
    });
    await question.getByRole('button', { name: w.open }).click();
    await question.evaluate((section) => void ((section.parentElement as HTMLFieldSetElement).disabled = true));
    come();
    await see(editor(question)).toHaveJSProperty('disabled', true);
    await page.unroute('**/_next/static/**');
  });

  test('leaves room for the field and "Check answer" on a small phone, and for the field on a turned one', async () => {
    const w = TEXT.sv;
    const on = await phone.newPage();
    for (const [width, height, check] of [[320, 568, true], [844, 390, false]] as const) {
      await on.setViewportSize({ width, height });
      await on.goto(`/sv/courses/${COURSE}/lessons/${NEXT_LESSON}`);
      const question = symbolic(on, w);
      await on.evaluate(() => localStorage.removeItem('qm:visual-editor'));
      await on.reload();
      await question.getByRole('button', { name: w.open }).tap();
      await expect(editor(question)).toBeFocused();
      // The draft of the test or the round before is still there. A longer formula and its note need more room.
      await on.keyboard.press('ControlOrMeta+A');
      await on.keyboard.press('Backspace');
      await expect(editor(question)).toHaveJSProperty('value', '');
      await build(on, question, true);
      await expectClear(on, editor(question));
      if (check) await expectClear(on, question.getByRole('button', { name: w.check }));
    }
    await on.close();
  });

  test('stands in the box in use of a vector, by keyboard', async () => {
    const w = WORDS.en;
    await page.goto(`/en/courses/${COURSE}/lessons/${NEXT_LESSON}`);
    const vector = page.locator('.qm-exercise').filter({ hasText: w.vector });
    await vector.getByRole('button', { name: TEXT.en.open }).click();
    await expect(vector.locator('math-field[aria-label="Row 1, column 1"]')).toBeFocused();
    // Each way on: Enter, Tab and an arrow key at the edge. The last key of a box is not lost.
    await page.keyboard.press('ControlOrMeta+A');
    // Enter and Tab select what stands in the next box, as in the text field.
    for (const [typed, on] of [['4/4', 'Enter'], ['9', 'Enter'], ['-1', 'Shift+Tab'], ['sqrt4', 'Tab'], ['-1', 'ArrowUp']] as const) {
      await page.keyboard.type(typed);
      await page.keyboard.press(on);
    }
    await expect(vector.locator('math-field[aria-label="Row 2, column 1"]')).toBeFocused();
    await expect(editor(vector)).toHaveCount(1);
    await vector.getByRole('button', { name: w.check }).click();
    await see(vector.getByText(w.right, { exact: true })).toBeVisible();
    await vector.getByRole('button', { name: TEXT.en.close }).click();
    await expect(vector.getByRole('textbox').nth(1)).toHaveValue('sqrt(4)');
  });

  test('leaves the text field when it cannot be loaded, and can be tried again', async () => {
    const w = TEXT.en;
    await page.goto(`/en/courses/${COURSE}/lessons/${NEXT_LESSON}`);
    const question = symbolic(page, w);
    await see(question.getByRole('button', { name: w.open })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.route('**/_next/static/**', (route) => route.abort());
    await question.getByRole('button', { name: w.open }).click();
    await see(question.getByRole('status').filter({ hasText: w.failed })).toBeVisible();
    await question.getByLabel(w.answer).fill('x + x');
    const graded = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/attempts'));
    await question.getByRole('button', { name: w.check }).click();
    expect(await (await graded).json()).toMatchObject({ correct: true });
    await page.unroute('**/_next/static/**');
    await question.getByRole('button', { name: w.open }).click();
    await see(editor(question)).toBeVisible();
  });
});
