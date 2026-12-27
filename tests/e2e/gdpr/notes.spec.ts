import { expect, type Page } from '@playwright/test';
import { COURSE, LESSON, see, signUp } from '../journeys/journey.js';
import { hasLocalStack, localStack, postInternal, SETTLE, WEB_URL, webIsUp, type Stack } from '../support/stack.js';
import { test } from '../support/test.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');

const LESSON_URL = `/en/courses/${COURSE}/lessons/${LESSON}`;
const TEXT = '# Mine <b>only</b>\nsecond line';

// LRN-08, on one shared browser: what a student writes in a lesson stays, and the next student finds nothing of it.
test.describe('notes and bookmarks in lessons', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: Stack;
  let page: Page;
  const note = () => page.getByRole('textbox', { name: 'Your note' });
  const save = () => page.getByRole('button', { name: 'Save the note' });
  const bookmark = () => page.getByRole('button', { name: 'Bookmark' });
  const lessonText = () => page.locator('article .qm-lesson-body').first();

  test.beforeAll(async ({ browser }) => {
    test.skip(!(await webIsUp()), 'needs pnpm dev start: the student app does not answer on 127.0.0.1:3000');
    stack = localStack();
    await expect(async () => {
      await postInternal(stack, 'jobs', 'content-publish');
      expect(await stack.sql('select 1 from content.items where id = $1 and published_version_en is not null', [LESSON])).toHaveLength(1);
    }).toPass(SETTLE);
    // A context, as one test opens a second tab.
    page = await (await browser.newContext({ baseURL: WEB_URL })).newPage();
  });
  test.afterAll(async () => {
    await page?.context().close();
    await stack?.end();
  });

  test('a visitor reads the lesson, and no note is asked for', async () => {
    const asked: string[] = [];
    page.on('request', (r) => void (r.url().includes('/v1/notes') && asked.push(r.url())));
    await page.goto(LESSON_URL);
    await see(lessonText()).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.goto('/en/notes');
    await see(page.locator('main, #qm-content').getByRole('link', { name: 'Sign in' }).first()).toBeVisible();
    expect(asked).toEqual([]);
  });

  test('a note and a bookmark survive a reload, a failed save too, and are on the page with all notes', async () => {
    await signUp(page, stack);
    await page.goto(LESSON_URL);
    await note().fill(TEXT);
    await page.route('**/api/content/v1/notes/**', (route) => route.abort());
    await save().click();
    await see(page.getByText('Your text is kept in this tab.')).toBeVisible();
    // The page loads again while the API is still down: the lesson is there, and so is the text.
    await page.reload();
    await see(lessonText()).toBeVisible();
    await see(note()).toHaveValue(TEXT);
    await page.unroute('**/api/content/v1/notes/**');
    await page.reload();
    await see(note()).toHaveValue(TEXT);
    await save().focus();
    await page.keyboard.press('Enter');
    await see(page.getByText('Saved.')).toBeVisible();
    await bookmark().click();
    await see(bookmark()).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]))).not.toContain('Mine');

    await page.reload();
    await see(note()).toHaveValue(TEXT);
    await see(bookmark()).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('link', { name: 'Your notes and bookmarks' }).click();
    await see(page.getByRole('link', { name: 'Limits' })).toHaveAttribute('href', LESSON_URL);
    // As text, with its signs and line break.
    await see(page.locator('.qm-note-text')).toHaveText(TEXT, { useInnerText: true });
  });

  test('both pages fit a screen of 320 px in Swedish', async () => {
    const size = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 640 });
    for (const path of [`/sv/courses/${COURSE}/lessons/${LESSON}`, '/sv/notes']) {
      await page.goto(path);
      if (path.endsWith('notes')) await page.getByText('Ändra anteckningen').click();
      await see(page.getByRole('textbox', { name: 'Din anteckning' })).toHaveValue(TEXT);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(320);
    }
    if (size) await page.setViewportSize(size);
  });

  test('a tab left open does nothing on the account of the student who signed in in another tab', async () => {
    await page.goto(LESSON_URL);
    await note().fill('Text of the first student');
    const second = await page.context().newPage();
    await second.goto('/en/account');
    await second.getByRole('button', { name: 'Sign out' }).click();
    await second.waitForURL((url) => !url.pathname.includes('/account'));
    await signUp(second, stack);
    for (const text of ['', 'Private text of the second student']) {
      if (text !== '') {
        await second.goto(LESSON_URL);
        await second.getByRole('textbox', { name: 'Your note' }).fill(text);
        await second.getByRole('button', { name: 'Save the note' }).click();
        await see(second.getByText('Saved.')).toBeVisible();
      }
      const answer = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/v1/notes/'));
      await save().click();
      expect((await answer).status()).toBe(401);
      await see(page.getByText('You are signed out. Sign in again to save your note.')).toBeVisible();
      await expect(note()).toHaveValue('Text of the first student');
      await expect(page.getByText('Private text')).toHaveCount(0);
      await second.goto(LESSON_URL);
      await see(second.getByRole('textbox', { name: 'Your note' })).toHaveValue(text);
    }
    // Back in the first tab as the second student: their own note, and nothing of the first one.
    await page.goto(LESSON_URL);
    await see(note()).toHaveValue('Private text of the second student');
    expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage }))).not.toContain('first student');
    await second.close();
  });

  test('the next student on this browser finds nothing of it', async () => {
    await page.goto(LESSON_URL);
    await note().fill('Not saved, and private');
    await page.goto('/en/account');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL((url) => !url.pathname.includes('/account'));
    expect(await page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]))).not.toMatch(/private|Mine/);
    await signUp(page, stack);
    await page.goto(LESSON_URL);
    await see(note()).toHaveValue('');
    await see(bookmark()).toHaveAttribute('aria-pressed', 'false');
    await page.goto('/en/notes');
    await see(page.getByText('You have no notes or bookmarks yet.')).toBeVisible();
  });
});
