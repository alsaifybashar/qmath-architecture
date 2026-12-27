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
    page = await browser.newPage({ baseURL: WEB_URL });
  });
  test.afterAll(async () => {
    await page?.close();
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
