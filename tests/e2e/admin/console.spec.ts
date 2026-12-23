import { createHmac } from 'node:crypto';
import { expect, type Locator, type Page } from '@playwright/test';
import { COURSE, LESSON, WIDGETS, emailedLink, see, seeQrCode, useWidgets } from '../journeys/journey.js';
import { ADMIN_URL, adminIsUp, hasLocalStack, localStack, type Stack } from '../support/stack.js';
import { createStudent, type Student } from '../support/student.js';
import { test } from '../support/test.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');

/** Seeded by scripts/dev/seed.sql. */
const QUESTION = '01JDEVSEEDEXERC1SE10000000';

/** RFC 6238 with the defaults every authenticator app uses: SHA-1, 30 s, 6 digits. */
function totp(secret: string): string {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const hash = createHmac('sha1', key).update(counter).digest();
  return String((hash.readUInt32BE((hash.at(-1) ?? 0) & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

test.describe('admin console: sign-in and the CMS', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: Stack;
  let page: Page;
  let admin: Student;

  test.beforeAll(async ({ browser }) => {
    test.skip(!(await adminIsUp()), `needs pnpm dev start: the admin app does not answer on ${ADMIN_URL}`);
    stack = localStack();
    admin = await createStudent(stack);
    await stack.sql("insert into admin.admins (admin_id, user_id, roles) values (admin.new_ulid(), $1, '{admin-super,cms-editor,cms-reviewer}')", [admin.userId]);
    page = await browser.newPage({ baseURL: ADMIN_URL });
  });
  test.afterAll(async () => {
    // The course the CMS test made is hidden, so runs do not fill the list; its author is this run's admin.
    if (admin) await stack.sql('update content.courses set archived_at = now() where created_by = (select admin_id from admin.admins where user_id = $1)', [admin.userId]);
    // The account stays like every e2e student, without its admin rights.
    if (admin) await stack.sql('update admin.admins set disabled_at = now() where user_id = $1', [admin.userId]);
    await page?.close();
    await stack?.end();
  });

  test('sign-in: the emailed link and a new authenticator open the console', async () => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Sign in' }).click();
    await page.getByLabel('E-mail').fill(admin.email);
    await page.getByRole('button', { name: 'Send sign-in link' }).click();
    await see(page.getByRole('status')).toContainText('a sign-in link is on its way');
    await page.goto(await emailedLink(admin.email));
    await see(page).toHaveURL(`${ADMIN_URL}/mfa`);
    await page.getByRole('button', { name: 'Set up authenticator' }).click();
    await seeQrCode(page);
    await page.getByLabel('Code').fill(totp(await page.locator('code').innerText()));
    await page.getByRole('button', { name: 'Verify' }).click();
    await see(page).toHaveURL(`${ADMIN_URL}/overview`);
  });

  test('CMS: the live preview renders maths and every widget', async () => {
    await page.goto(`/content/items/${LESSON}?from=1&preview=1`);
    await see(page.getByRole('region', { name: /Saved preview of version/ }).locator('.katex').first()).toBeVisible();
    await page.getByLabel(/^Widgets/).fill(JSON.stringify(WIDGETS));
    await useWidgets(page);
  });

  test('CMS: an author builds a course by clicking, and a refused save names the field and keeps the form', async () => {
    const name = `E2E course ${Date.now()}`;
    const course = page.getByRole('region', { name });
    const open = (text: string) => course.locator('summary', { hasText: text }).click();
    /** Fills a form's titles or names in both languages and submits it. */
    const save = async (form: Locator, en: string, sv: string, button: string) => {
      await form.getByLabel(/\(English\)/).first().fill(en);
      await form.getByLabel(/\(Swedish\)/).first().fill(sv);
      await form.getByRole('button', { name: button }).click();
    };
    const lesson = async (en: string, sv: string) => {
      await page.getByRole('link', { name: 'Courses' }).click();
      await open('New lesson');
      await save(course.getByRole('form', { name: 'New lesson' }), en, sv, 'New lesson');
      await see(page.getByRole('heading', { level: 1, name: `${en} / ${sv}` })).toBeVisible();
    };

    await page.getByRole('link', { name: 'Content' }).first().click();
    await save(page.getByRole('form', { name: 'New course' }), name, 'E2E-kurs', 'New course');
    await open('New chapter');
    await save(course.getByRole('form', { name: 'New chapter' }), 'Basics', 'Grunder', 'Save chapter');
    await see(course.getByRole('heading', { name: 'Chapter 1: Basics / Grunder' })).toBeVisible();
    for (const [en, sv] of [['Limits', 'Gränsvärden'], ['Series', 'Serier']] as const) {
      await open('Topics');
      await save(course.getByRole('form', { name: 'New topic' }), en, sv, 'New topic');
      await see(page.getByRole('status')).toHaveText('Topic saved.');
    }

    await see(course.locator('summary', { hasText: 'Topics (2)' })).toBeVisible();
    await open('New lesson');
    await save(course.getByRole('form', { name: 'New lesson' }), 'First', 'Första', 'New lesson');
    await see(page.getByRole('heading', { level: 1, name: 'First / Första' })).toBeVisible();
    await lesson('Second', 'Andra');
    const edit = page.getByRole('form', { name: 'Edit title and place' });
    if (!(await edit.isVisible())) await page.locator('summary', { hasText: 'Edit title and place' }).click();
    await edit.getByLabel('Place among the lessons of the course').fill('1');
    await save(edit, 'Opening', 'Inledning', 'Save title and place');
    await see(page.getByRole('heading', { level: 1, name: 'Opening / Inledning' })).toBeVisible();
    await page.getByRole('link', { name: 'Courses' }).click();
    // Both lessons sit in the chapter, in the new order.
    await see(course.getByRole('listitem').filter({ has: page.getByRole('link', { name: /^New exercise/ }) })).toHaveText([/^Opening \/ Inledning/, /^First \/ Första/]);

    // Moves a lesson into chapter 1, then renames the chapter it left: the lesson stays where it was moved.
    await open('New chapter');
    const added = course.getByRole('form', { name: 'New chapter' });
    await added.getByRole('checkbox', { name: /^Opening/ }).check();
    await save(added, 'Advanced', 'Fördjupning', 'Save chapter');
    await see(course.getByRole('heading', { name: 'Chapter 2: Advanced / Fördjupning' })).toBeVisible();
    const chapter = (title: string) => course.getByRole('form', { name: `Edit chapter: ${title}` });
    await open('Edit chapter: Advanced');
    await expect(chapter('Advanced / Fördjupning').getByRole('checkbox', { name: /^Opening/ })).toBeChecked();
    await open('Edit chapter: Basics');
    await chapter('Basics / Grunder').getByRole('checkbox', { name: /^Opening/ }).check();
    await chapter('Basics / Grunder').getByRole('button', { name: 'Save chapter' }).click();
    const advanced = chapter('Advanced / Fördjupning').getByRole('checkbox', { name: /^Opening/ });
    await see(advanced).not.toBeChecked();
    await save(chapter('Advanced / Fördjupning'), 'Extra', 'Extra', 'Save chapter');
    await see(course.getByRole('heading', { name: 'Chapter 2: Extra / Extra' })).toBeVisible();
    await expect(chapter('Basics / Grunder').getByRole('checkbox', { name: /^Opening/ })).toBeChecked();

    await course.getByRole('link', { name: /^New exercise ?: Opening \/ Inledning$/ }).click();
    const question = page.getByRole('region', { name: 'New exercise' });
    const type = question.getByLabel('Question type');
    const key = question.getByLabel(/^Answer key/);
    const topic = question.getByRole('checkbox', { name: 'Limits / Gränsvärden' });
    await type.selectOption('tf');
    await question.getByLabel('Question (English)').fill('Is $1 < 2$?');
    await question.getByLabel('Question (Swedish)').fill('Är $1 < 2$?');
    await key.fill('"yes"');
    await question.getByLabel(/^Position/).fill('3');
    await question.getByLabel('Premium').check();
    await topic.check();
    await question.getByRole('button', { name: 'Save question' }).click();
    await see(question.getByRole('alert').getByRole('listitem')).toHaveText(['Answer key: Does not fit a tf question']);
    await expect(type).toHaveValue('tf');
    await expect(question.getByLabel('Question (Swedish)')).toHaveValue('Är $1 < 2$?');
    await expect(question.getByLabel(/^Position/)).toHaveValue('3');
    await expect(question.getByLabel('Premium')).toBeChecked();
    await expect(topic).toBeChecked();

    await key.fill('true');
    await question.getByRole('button', { name: 'Save question' }).click();
    await see(page.getByRole('status').filter({ hasText: 'Question saved.' })).toBeVisible();
    // The saved question opens in the editor with its topic, and only its topic, ticked.
    await see(page.getByRole('checkbox', { name: 'Limits / Gränsvärden' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Series / Serier' })).not.toBeChecked();
  });

  test('every console page opens in both languages', async ({ browser }) => {
    const state = await page.context().storageState();
    for (const locale of ['en', 'sv']) {
      const tab = await browser.newPage({ baseURL: ADMIN_URL, locale, storageState: state });
      for (const path of [
        '/', '/sign-in', '/no-access', '/overview', '/users', `/users/${admin.userId}`, `/users/${admin.userId}/billing`, '/gdpr', '/billing', '/maintenance', '/health', '/flags', '/costs', '/audit',
        '/content', `/content/items/${LESSON}`, '/content/questions', `/content/questions?edit=${QUESTION}`, `/content/questions?course=${COURSE}&lesson=${LESSON}`, `/content/exam-templates?course=${COURSE}`,
      ]) {
        await tab.goto(path, { waitUntil: 'networkidle' });
        expect(new URL(tab.url()).pathname, 'not sent elsewhere').toBe(path.split('?')[0]);
        await see(tab.getByRole('heading', { level: 1 }).first(), path).toBeVisible();
      }
      await tab.close();
    }
  });
});
