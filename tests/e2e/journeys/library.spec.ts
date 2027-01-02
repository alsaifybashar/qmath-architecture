import { expect, type Browser, type Page } from '@playwright/test';
import { hasLocalStack, localStack, WEB_URL, webIsUp, type Stack } from '../support/stack.js';
import { createStudent, type Student } from '../support/student.js';
import { test } from '../support/test.js';
import { consentEssentialOnly, see } from './journey.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');

const SECTION = '/en/library/austin-linear-algebra/sec-eigen-intro';
/** "State the geometric effect that scalar multiplication has on the vector v. Then sketch all the vectors …" */
const BLOCK = 'ula-preview-4-1-b-1-1';
const COMMENT = 'Ask about <b>this</b> on Thursday';

const text = (page: Page) => page.locator('.qm-book-text');
const choices = (page: Page) => page.getByRole('dialog', { name: 'Mark the text' });
const marks = (page: Page) => page.getByRole('region', { name: 'Your marks', includeHidden: true }).getByRole('listitem', { includeHidden: true });
/** The list of the marks stands in this panel. */
const openContents = (page: Page) => page.getByRole('button', { name: 'Contents' }).click();
const bookmark = (page: Page) => page.getByRole('button', { name: 'Bookmark' });
const stored = (page: Page) => page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]));

async function signIn(page: Page, student: Student): Promise<void> {
  await page.goto('/en/sign-in');
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Sign in', exact: true }) });
  await form.getByLabel('Email').fill(student.email);
  await form.getByLabel('Password').fill(student.password);
  await form.getByRole('button', { name: 'Sign in' }).click();
  await see(page).toHaveURL(/\/en\/dashboard$/);
}

/** The section with what belongs to a signed-in student. */
async function openSection(page: Page): Promise<void> {
  await page.goto(SECTION);
  await see(text(page).locator('.katex').first()).toBeVisible();
  await see(text(page).locator('.qm-block-button').first()).toBeAttached();
}

/** Selects with the mouse, from inside the word `from` to inside the word `to`. */
async function select(page: Page, from: string, to: string): Promise<void> {
  const block = page.locator(`[id="${BLOCK}"]`);
  await block.scrollIntoViewIfNeeded();
  const middle = (word: string) =>
    block.evaluate((el, part) => {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
        const at = n.data.indexOf(part);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(n, at);
        range.setEnd(n, at + part.length);
        const { x, y, width, height } = range.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
      }
      throw new Error(`no "${part}"`);
    }, word);
  const [a, b] = [await middle(from), await middle(to)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
  await see(choices(page)).toBeVisible();
}

const newPage = async (browser: Browser) => (await browser.newContext({ baseURL: WEB_URL, viewport: { width: 1512, height: 900 } })).newPage();

// LIB-05: what a student writes in a book is there on every device, and the next student finds nothing of it.
test.describe('marks in a book', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: Stack;
  let student: Student;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    test.skip(!(await webIsUp()), 'needs pnpm dev start: the student app does not answer on 127.0.0.1:3000');
    stack = localStack();
    student = await createStudent(stack);
    page = await newPage(browser);
  });
  test.afterAll(async () => {
    await page?.context().close();
    await stack?.end();
  });

  test('a visitor reads the book, and no mark is asked for', async () => {
    const asked: string[] = [];
    page.on('request', (r) => void (/\/v1\/(annotations|reading-positions)/.test(r.url()) && asked.push(r.url())));
    await page.goto(SECTION);
    await see(text(page).locator('.katex').first()).toBeVisible();
    await openContents(page);
    await expect(page.getByText('you need an account')).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(asked).toEqual([]);
  });

  test('a passage with a formula, a comment and a bookmark survive a reload, a failed save too', async () => {
    await signIn(page, student);
    await consentEssentialOnly(page);
    await openSection(page);
    await page.route('**/api/content/v1/annotations/**', (route) => route.abort());
    await select(page, 'multiplication', 'sketch');
    await choices(page).getByRole('button', { name: 'Comment' }).click();
    await choices(page).getByLabel('Your comment').fill(COMMENT);
    await choices(page).getByRole('button', { name: 'Save' }).click();
    await see(choices(page).getByText('It is kept in this tab.')).toBeVisible();
    await page.unroute('**/api/content/v1/annotations/**');
    await openSection(page);
    await see(marks(page)).toContainText([COMMENT]);
    await page.getByRole('button', { name: 'Save now' }).click();
    // While it is being saved the page says "Saving…", so the words alone do not show that it is.
    await expect.poll(() => stored(page), { timeout: 60_000 }).not.toContain('Thursday');
    await expect(page.getByText('not saved yet')).toHaveCount(0);

    await openContents(page);
    await marks(page).getByRole('button').click();
    await choices(page).getByRole('button', { name: 'Unsure' }).click();
    await see(marks(page)).toContainText(['Unsure']);
    // The icons went on the way down to the mark.
    await page.mouse.move(700, 400);
    await page.mouse.wheel(0, -200);
    await see(bookmark(page)).toBeInViewport();
    await bookmark(page).click();
    await see(bookmark(page)).toHaveAttribute('aria-pressed', 'true');
    await page.waitForLoadState('networkidle');
    expect(await stored(page)).not.toContain('Thursday');

    await openSection(page);
    await see(bookmark(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(marks(page)).toHaveCount(1);
    await expect(marks(page)).toContainText(['multiplication has on the vector']);
    await expect(marks(page).locator('.katex')).toHaveCount(1);
    // The words that were marked are the ones that are drawn.
    expect(await page.evaluate(() => [...(CSS.highlights.get('qm-unsure') ?? [])].map(String).join())).toMatch(/^multiplication has on the vector .*Then sketch$/s);
  });

  test('a second browser finds all of it, and where to go on reading', async ({ browser }) => {
    const second = await newPage(browser);
    await signIn(second, student);
    await second.goto('/en/notes');
    const books = second.getByRole('region', { name: 'Books' });
    await see(books.getByText(COMMENT)).toBeVisible();
    await expect(books.getByRole('listitem')).toHaveCount(2);
    await expect(books.getByText('Bookmark')).toBeVisible();
    await see(books.locator('.katex')).toHaveCount(1);
    await books.getByRole('link').filter({ hasText: COMMENT }).click();
    await see(second).toHaveURL(new RegExp(`${SECTION}#${BLOCK}$`));
    await see(second.locator(`[id="${BLOCK}"]`)).toBeInViewport();
    await second.goto('/en/library');
    await see(second.getByRole('link', { name: 'Continue reading', exact: true })).toHaveAttribute('href', SECTION);
    await second.context().close();
  });

  test('the next student on this device finds nothing of it', async () => {
    await openSection(page);
    await select(page, 'State', 'geometric');
    await choices(page).getByRole('button', { name: 'Comment' }).click();
    await choices(page).getByLabel('Your comment').fill('Not saved, and private');
    await page.goto('/en/account');
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.waitForURL((url) => !url.pathname.includes('/account'));
    expect(await stored(page)).not.toMatch(/private|Thursday/);
    await signIn(page, await createStudent(stack));
    // Before this student has opened a section: after that, "Continue reading" would be their own. "Start reading" also stands there without an answer.
    const position = page.waitForResponse((r) => r.url().includes('/v1/reading-positions/'));
    await page.goto('/en/library');
    expect(await (await position).json()).toMatchObject({ sectionId: null });
    const card = page.getByRole('region', { name: 'Understanding Linear Algebra' });
    await see(card.getByRole('link', { name: 'Start reading' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Continue reading' })).toHaveCount(0);
    await expect(card).not.toContainText('eigenvalues');

    await openSection(page);
    await openContents(page);
    await see(page.getByText('No marks in this section yet.')).toBeVisible();
    await expect(bookmark(page)).toHaveAttribute('aria-pressed', 'false');
    await page.goto('/en/notes');
    await see(page.getByText('You have no marks in books yet.')).toBeVisible();
  });
});
