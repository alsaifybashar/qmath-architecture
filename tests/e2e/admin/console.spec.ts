import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';
import { COURSE, LESSON, WIDGETS, see, useWidgets } from '../journeys/journey.js';
import { signInAdmin, takeOffline, totp } from '../support/admin.js';
import { ADMIN_URL, SETTLE, adminIsUp, hasLocalStack, localStack, postInternal, type Stack } from '../support/stack.js';
import { createStudent, type Student } from '../support/student.js';
import { test } from '../support/test.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');

/** Seeded by scripts/dev/seed.sql. */
const QUESTION = '01JDEVSEEDEXERC1SE10000000';

test.describe('admin console: sign-in and the CMS', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: Stack;
  let page: Page;
  let admin: Student;
  let secret: string;

  test.beforeAll(async ({ browser }) => {
    test.skip(!(await adminIsUp()), `needs pnpm dev start: the admin app does not answer on ${ADMIN_URL}`);
    stack = localStack();
    admin = await createStudent(stack);
    await stack.sql("insert into admin.admins (admin_id, user_id, roles) values (admin.new_ulid(), $1, '{admin-super,cms-editor,cms-reviewer}')", [admin.userId]);
    page = await browser.newPage({ baseURL: ADMIN_URL });
  });
  test.afterAll(async () => {
    try {
      // The courses these tests made; created_by is the admin's qm:uid.
      const courses = admin ? await stack.sql<{ id: string }>('select id from content.courses where created_by = $1 and archived_at is null', [admin.userId]) : [];
      for (const { id } of courses) await takeOffline(stack, page, id);
    } finally {
      // The account stays like every e2e student, without its admin rights.
      if (admin) await stack.sql('update admin.admins set disabled_at = now() where user_id = $1', [admin.userId]);
      await page?.close();
      await stack?.end();
    }
  });

  test('sign-in: the emailed link and a new authenticator open the console', async () => {
    secret = await signInAdmin(page, admin.email);
  });

  test('CMS: the live preview renders maths and every widget', async () => {
    await page.goto(`/content/items/${LESSON}?from=1&preview=1`);
    await see(page.getByRole('region', { name: /Saved preview of version/ }).locator('.katex').first()).toBeVisible();
    await page.getByLabel(/^Widgets/).fill(JSON.stringify(WIDGETS));
    await useWidgets(page);
    const widget = page.locator('.qm-widget').filter({ has: page.getByRole('img', { name: 'Surface z = x*y' }) });
    await see(widget.locator('.qm-widget-control')).toHaveCSS('display', 'flex');
    for (const [colorScheme, accent] of [['dark', 'rgb(242, 166, 90)'], ['light', 'rgb(180, 83, 9)']] as const) {
      await page.emulateMedia({ colorScheme });
      await see(widget.locator('.qm-widget-mesh').first()).toHaveCSS('stroke', accent);
    }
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

  test('CMS: a course goes from draft to live on the review page, one code per step, by keyboard', async () => {
    const [course] = await stack.sql<{ id: string }>('select id from content.courses where created_by = $1 and archived_at is null order by created_at desc limit 1', [admin.userId]);
    const lessons = await stack.sql<{ id: string }>("select id from content.items where course_id = $1 and item_type = 'lesson' order by position", [course?.id]);
    // Someone else wrote them: with a second active admin nobody approves their own version (ADR-0054).
    for (const [i, locale] of [[0, 'en'], [0, 'sv'], [1, 'en']] as const) {
      await stack.sql(
        `insert into content.item_versions (item_id, version, locale, body, author_id)
         select $1, coalesce(max(version), 0) + 1, $2, '{"markdown":"# Limits","changeNote":"e2e"}', $3 from content.item_versions where item_id = $1`,
        [lessons[i]?.id, locale, course?.id],
      );
    }
    await stack.sql('update content.item_versions v set author_id = $1 from content.items i where i.id = v.item_id and i.course_id = $1', [course?.id]);

    await page.goto(`/content/review?course=${course?.id}`);
    await see(page.getByRole('row')).toHaveCount(5);
    const steps = page.getByRole('navigation', { name: 'Next step' });
    const status = page.getByRole('status');
    /** Ticks the whole page and runs the step, with the keyboard only. */
    const press = async (step: string, count: number) => {
      const all = page.getByRole('checkbox', { name: 'Tick every version on this page' });
      if (!(await all.isChecked())) {
        await all.focus();
        await page.keyboard.press('Space');
      }
      const button = page.getByRole('button', { name: `${step} (${count})` });
      await see(button).toBeVisible();
      const code = page.getByLabel('Authenticator code');
      if (await code.isVisible()) await code.fill(totp(secret));
      await button.focus();
      await page.keyboard.press('Enter');
    };

    await steps.getByRole('link', { name: 'Submit for review' }).click();
    await press('Submit for review', 4);
    await see(status.first()).toHaveText('Done: 4. Failed: 0. Left, still ticked: 0.');
    await see(page.getByText('Nothing here needs this step.')).toBeVisible();

    await steps.getByRole('link', { name: 'Approve' }).click();
    await see(page.getByText(/^Approving means that you have opened the link under Check/)).toBeVisible();
    await page.getByRole('checkbox', { name: 'Tick every version on this page' }).check();
    await page.getByLabel('Authenticator code').fill('000000');
    await page.getByRole('button', { name: 'Approve (4)' }).click();
    await see(page.locator('p[role=alert]')).toContainText('That authenticator code did not work');
    await press('Approve', 4);
    await see(status.first()).toHaveText('Done: 4. Failed: 0. Left, still ticked: 0.');

    // The first lesson's second language waits, and the exercise has no solution yet.
    await steps.getByRole('link', { name: 'Publish' }).click();
    await press('Publish', 4);
    await see(page.getByText('Done: 2. Failed: 1. Left, still ticked: 1.')).toBeVisible();
    await see(page.getByText(/This item first needs: a solution in English, a solution in Swedish/)).toBeVisible();
    await see(page.getByRole('region', { name: 'Publishing' })).toBeVisible();
    await expect(async () => {
      await postInternal(stack, 'jobs', 'content-publish');
      await expect(page.getByText('Running: 0. Live: 2. Failed: 0.')).toBeVisible();
    }).toPass(SETTLE);
    await press('Publish', 2);
    await see(page.getByText('Done: 1. Failed: 1. Left, still ticked: 0.')).toBeVisible();

    // A failed publish says why, here and on the item page, and the version can be ticked again.
    await expect(async () => {
      await postInternal(stack, 'jobs', 'content-publish');
      await expect(page.getByText('Running: 0. Live: 1. Failed: 0.')).toBeVisible();
    }).toPass(SETTLE);
    const [second] = await stack.sql<{ id: string }>(
      `with v as (insert into content.item_versions (item_id, version, locale, status, body, author_id, reviewer_id)
         values ($1, 9, 'sv', 'approved', '{"markdown":"# Serier"}', $2, $3) returning item_id)
       insert into content.publish_jobs (id, item_id, version, status, error_code, requested_by, finished_at)
       select admin.new_ulid(), item_id, 9, 'failed', 'CONTEXT_PACK_TOO_LARGE', $3, now() from v returning item_id as id`,
      [lessons[1]?.id, course?.id, admin.userId],
    );
    await page.goto(`/content/review?course=${course?.id}&step=publish`);
    const row = page.getByRole('row').filter({ hasText: 'The lesson is too long.' });
    await see(row.getByRole('checkbox')).toBeEnabled();
    await page.goto(`/content/items/${second?.id}`);
    await see(page.locator('p[role=alert]')).toHaveText(/^Version 9: Publishing failed. The lesson is too long./);
  });

  test('CMS: course files are checked, imported whole and refused the second time', async () => {
    const [course] = await stack.sql<{ id: string }>(
      `with new as (select admin.new_ulid() as id)
       insert into content.courses (id, slug, title, created_by) select id, lower(id), '{"en":"E2E import","sv":"E2E-import"}', $1 from new returning id`,
      [admin.userId],
    );
    const sample = (name: string) => ({ name, mimeType: 'text/plain', buffer: readFileSync(new URL(`../../../docs/operations/sample-course/${name}`, import.meta.url)) });
    const names = ['exam-questions.txt', 'exam.txt', 'lesson-1.txt', 'lesson-2.txt'];
    await page.goto(`/content/import?course=${course?.id}`);
    const files = page.getByLabel('Course files (.txt)');
    // Chosen before hydration, the files would never reach the page's code.
    await expect(async () => {
      await files.setInputFiles([...names.map(sample), { name: 'x-broken.txt', mimeType: 'text/plain', buffer: Buffer.from('=== Exam ===\nTitle (sv): Prov\n') }]);
      await expect(page.getByRole('button', { name: 'Import 4 files' })).toBeVisible({ timeout: 2_000 });
    }).toPass(SETTLE);
    await expect(page.getByRole('region', { name: 'x-broken.txt' })).toContainText('Line 1: Add "Title (en):" with a value.');
    const lesson = page.getByRole('region', { name: 'lesson-1.txt' });
    await expect(lesson).toContainText('Chapter: Derivata / Derivatives');
    await expect(lesson).toContainText('New chapter');
    await lesson.locator('summary').first().click();
    await lesson.locator('summary', { hasText: 'Exercises: 4' }).click();
    await expect(lesson.getByRole('table', { name: 'Exercises: 4' }).getByRole('row').nth(3)).toContainText('0.236');
    await expect(page.getByText(/the import stops before the first file with errors.*x-broken\.txt/)).toBeVisible();
    await page.getByRole('button', { name: 'Import 4 files' }).click();
    await see(page.getByRole('status')).toHaveText('Imported: 4. Not imported: x-broken.txt.');

    await files.setInputFiles(names.slice(0, 2).map(sample));
    await page.getByRole('button', { name: 'Import 2 files' }).click();
    await see(page.getByRole('status')).toHaveText('Imported: 4. Stopped at exam-questions.txt. Not imported: exam-questions.txt, exam.txt.');
    await see(page.getByRole('region', { name: 'exam-questions.txt' })).toContainText('Line 4, Exam question 1, Question: Already in the course: Vilken linje');

    await page.getByRole('link', { name: 'Preview in English' }).first().click();
    await see(page.getByRole('region', { name: 'Saved preview of version 2' })).toContainText('The derivative describes how fast');
    await page.goto(`/content/review?course=${course?.id}`);
    // Two lessons with a version per language, eight exercises, five exam questions and the exam, under the heading row.
    await see(page.getByRole('row')).toHaveCount(4 + 8 + 5 + 1 + 1);
  });

  test('CMS: an exam question with random numbers shows its draws before it is saved, by keyboard and on a narrow screen', async () => {
    const [course] = await stack.sql<{ id: string }>(
      `with new as (select admin.new_ulid() as id),
            course as (insert into content.courses (id, slug, title, created_by) select id, lower(id), '{"en":"E2E random","sv":"E2E-slumptal"}', $1 from new)
       insert into content.topics (id, course_id, title, created_by) select admin.new_ulid(), id, '{"en":"Products","sv":"Produkter"}', $1 from new returning course_id as id`,
      [admin.userId],
    );
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(`/content/questions?course=${course?.id}`, { waitUntil: 'networkidle' });
    const form = page.getByRole('region', { name: 'New exam question' });
    const numbers = form.getByLabel('Random numbers');
    const show = form.getByRole('button', { name: 'Show examples' });
    const examples = form.getByRole('region', { name: 'Examples', exact: true });
    await form.getByLabel('Question (English)').fill('Compute ${{a}} \\cdot {{b}}$.');
    await form.getByLabel('Question (Swedish)').fill('Beräkna ${{a}} \\cdot {{b}}$.');
    await form.getByLabel(/^Answer key/).fill('a*b');
    await form.getByRole('textbox', { name: 'Solution (English)' }).fill('It is ${{a*b}}$.');
    await form.getByRole('textbox', { name: 'Solution (Swedish)' }).fill('Det är ${{a*b}}$.');
    await form.getByRole('checkbox', { name: 'Products / Produkter' }).check();

    await numbers.fill('a = 2 to 9\nb = 2 till 9');
    await show.press('Enter');
    await see(form.getByRole('alert')).toContainText('Line 2, "b = 2 till 9", cannot be read');
    await expect(numbers).toHaveAccessibleDescription(/Line 2/);
    await numbers.fill('a = 2 to 9\nb = -5 to 5 step 0.5 not 0, 1');
    await show.press('Enter');
    await see(examples).toBeFocused();
    await expect(examples.getByRole('region', { name: /^Example \d$/ })).toHaveCount(3);
    await expect(examples).not.toContainText('{{');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 'no sideways scroll').toBeLessThanOrEqual(0);
    expect(await stack.sql('select 1 from content.items where course_id = $1', [course?.id])).toHaveLength(0);

    await form.getByRole('button', { name: 'Save question' }).press('Enter');
    await see(page).toHaveURL(/edit=[0-9A-Z]{26}/);
    await see(page.getByLabel('Random numbers')).toHaveValue('a = 2 to 9\nb = -5 to 5 step 0.5 not 0, 1');
    await see(page.getByRole('region', { name: 'Examples of version 1' })).toBeVisible();
    await page.getByRole('link', { name: /\(examQuestion\)/ }).first().click();
    await see(page).toHaveURL(/\/content\/items\/[0-9A-Z]{26}/);
    await see(page.getByRole('heading', { name: 'Examples of version 1' })).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  test('every console page opens in both languages', async ({ browser }) => {
    const state = await page.context().storageState();
    for (const locale of ['en', 'sv']) {
      const tab = await browser.newPage({ baseURL: ADMIN_URL, locale, storageState: state });
      for (const path of [
        '/', '/sign-in', '/no-access', '/overview', '/users', `/users/${admin.userId}`, `/users/${admin.userId}/billing`, '/gdpr', '/billing', '/maintenance', '/health', '/flags', '/costs', '/audit',
        '/content', `/content/items/${LESSON}`, `/content/items/${QUESTION}`, '/content/questions', `/content/questions?edit=${QUESTION}`, `/content/questions?course=${COURSE}&lesson=${LESSON}`, `/content/exam-templates?course=${COURSE}`, `/content/review?course=${COURSE}&step=approve`, `/content/import?course=${COURSE}`,
      ]) {
        await tab.goto(path, { waitUntil: 'networkidle' });
        expect(new URL(tab.url()).pathname, 'not sent elsewhere').toBe(path.split('?')[0]);
        await see(tab.getByRole('heading', { level: 1 }).first(), path).toBeVisible();
      }
      await tab.close();
    }
  });
});
