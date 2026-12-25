import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';
import { freshTotp, signInAdmin } from '../support/admin.js';
import { ADMIN_URL, SETTLE, WEB_URL, adminIsUp, hasLocalStack, localStack, postInternal, pump, webIsUp, type Stack } from '../support/stack.js';
import { createStudent, type Student } from '../support/student.js';
import { test } from '../support/test.js';
import { see, signUp } from './journey.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');

const COURSE = { en: 'Sample course in derivatives', sv: 'Exempelkurs i derivata' };
const FILES = ['lesson-1.txt', 'lesson-2.txt', 'exam-questions.txt', 'exam.txt'];
const sample = (name: string) => readFileSync(new URL(`../../../docs/operations/sample-course/${name}`, import.meta.url), 'utf8');

/** What the test expects comes from the files it imports, so editing the sample course cannot make it drift. */
const sections = (file: string, name: string) => sample(file).split(/^(?==== )/m).filter((s) => s.startsWith(`=== ${name} ===\n`)).map((s) => s.slice(s.indexOf('\n') + 1).trim());
const field = (section: string, name: string) => section.split('\n').find((l) => l.startsWith(`${name}: `))?.slice(name.length + 2) ?? '';
/** The longest piece of a text without formulas, which the page shows as it is written. */
const plain = (text: string) => text.split(/\$[^$]*\$|`[^`]*`/).map((t) => t.trim()).sort((a, b) => b.length - a.length)[0] ?? '';
const question = (section: string) => ({
  type: field(section, 'Type'),
  topic: field(section, 'Topics').split(';')[0]?.split(' / ')[1] ?? '',
  options: /\nOptions:\n([\s\S]*?)\nAnswer key: /.exec(section)?.[1]?.split('\n') ?? [],
  key: field(section, 'Answer key'),
  units: field(section, 'Units'),
  stem: plain(field(section, 'Question (en)')),
  solution: plain(field(section, 'Solution (en)')),
});
type Question = ReturnType<typeof question>;

const lesson = (file: string, lang: 'en' | 'sv') => ({ title: field(sections(file, 'Lesson')[0] ?? '', `Title (${lang})`), intro: sections(file, `Body (${lang})`)[0]?.split('\n')[0] ?? '' });
const EXERCISES = sections('lesson-1.txt', 'Exercise').map(question);
const EXAM_QUESTIONS = sections('exam-questions.txt', 'Exam question').map(question);
const EXAM_TITLE = field(sections('exam.txt', 'Exam')[0] ?? '', 'Title (en)');
/** One per lesson and language, one per question, and the exam. */
const VERSIONS = 2 * 2 + sections('lesson-1.txt', 'Exercise').length + sections('lesson-2.txt', 'Exercise').length + EXAM_QUESTIONS.length + 1;

async function answer(scope: Locator, q: Question, value = q.key): Promise<void> {
  if (q.type === 'mc') return scope.locator(`input[type="radio"][value=${JSON.stringify(value)}]`).check();
  if (q.type === 'tf') return scope.getByRole('radio', { name: value === 'true' ? 'True' : 'False', exact: true }).check();
  await scope.getByLabel('Your answer').fill(value);
  if (q.units) await scope.getByLabel('Unit').fill(q.units);
}

// Course files to exam result, each step in the browser as an author or a student does it.
test.describe('full chain: import → review → publish → lesson → exam → dashboard', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: Stack;
  let admin: Student;
  let secret = '';
  let courseId = '';
  let others: string[] = [];
  let author: Page;
  let student: Page;

  test.beforeAll(async ({ browser }) => {
    test.skip(!(await webIsUp()) || !(await adminIsUp()), 'needs pnpm dev start: the apps do not answer on 127.0.0.1:3000 and :3001');
    stack = localStack();
    admin = await createStudent(stack);
    // Only a sole active admin may approve their own versions (ADR-0054), so the seeded admin and any left by another
    // suite are disabled until `afterAll`. A killed run leaves them disabled: `pnpm dev:reset`.
    others = (await stack.sql<{ admin_id: string }>('update admin.admins set disabled_at = now() where disabled_at is null returning admin_id')).map((a) => a.admin_id);
    await stack.sql("insert into admin.admins (admin_id, user_id, roles) values (admin.new_ulid(), $1, '{admin-super,cms-editor,cms-reviewer}')", [admin.userId]);
    author = await browser.newPage({ baseURL: ADMIN_URL });
    student = await browser.newPage({ baseURL: WEB_URL });
    // Every confirmation: before the exam starts and before it is submitted.
    student.on('dialog', (dialog) => void dialog.accept());
  });

  test.afterAll(async () => {
    try {
      if (courseId) await takeOffline();
    } finally {
      if (admin) await stack.sql('update admin.admins set disabled_at = now() where user_id = $1', [admin.userId]);
      if (others.length > 0) await stack.sql('update admin.admins set disabled_at = null where admin_id = any ($1)', [others]);
      await author?.close();
      await student?.close();
      await stack?.end();
    }
  });

  /** Unpublishes the course as an admin does, so the other suites find only the seeded lessons and a re-run starts clean. */
  async function takeOffline(): Promise<void> {
    const live = await stack.sql<{ id: string }>('select id from content.items where course_id = $1 and published_version is not null and unpublished_at is null', [courseId]);
    for (const { id } of live) {
      const res = await author.request.post(`/api/admin/v1/cms/items/${id}/unpublish`, { headers: { origin: ADMIN_URL } });
      expect(res.status(), await res.text()).toBe(200);
    }
    await expect(async () => {
      await postInternal(stack, 'jobs', 'content-publish');
      await pump(stack, ['content', 'exams', 'adaptive']);
      expect(await stack.sql("select 1 from content.publish_jobs j join content.items i on i.id = j.item_id where i.course_id = $1 and j.status in ('queued', 'running')", [courseId])).toHaveLength(0);
      expect(await stack.sql('select 1 from adaptive.topic_items where course_id = $1 and unpublished_at is null', [courseId])).toHaveLength(0);
    }).toPass(SETTLE);
    await stack.sql('update content.courses set archived_at = now() where id = $1', [courseId]);
  }

  /** Ticks every version on the review page and runs the step, with a new code where the step asks for one. */
  async function runStep(step: 'Submit for review' | 'Approve' | 'Publish', count: number): Promise<void> {
    const all = author.getByRole('checkbox', { name: 'Tick every version on this page' });
    const button = author.getByRole('button', { name: `${step} (${count})`, exact: true });
    // Unticked first: a tick made before hydration never reached the page's code.
    await expect(async () => {
      await all.uncheck({ timeout: 5_000 });
      await all.check({ timeout: 5_000 });
      await expect(button).toBeVisible({ timeout: 2_000 });
    }).toPass(SETTLE);
    if (step !== 'Submit for review') await author.getByLabel('Authenticator code').fill(await freshTotp(secret));
    await button.click();
  }
  const stepResult = (done: number, left: number) => see(author.getByText(`Done: ${done}. Failed: 0. Left, still ticked: ${left}.`)).toBeVisible();

  test('author: the only admin signs in and creates the course', async () => {
    secret = await signInAdmin(author, admin.email);
    await author.getByRole('link', { name: 'Content' }).first().click();
    const form = author.getByRole('form', { name: 'New course' });
    await form.getByLabel(/\(English\)/).first().fill(COURSE.en);
    await form.getByLabel(/\(Swedish\)/).first().fill(COURSE.sv);
    await form.getByRole('button', { name: 'New course' }).click();
    const course = author.getByRole('region', { name: `${COURSE.en} / ${COURSE.sv}` });
    await course.getByRole('link', { name: 'Import files' }).click();
    await see(author).toHaveURL(/\/content\/import\?course=[0-9A-Z]{26}$/);
    courseId = new URL(author.url()).searchParams.get('course') ?? '';
  });

  test('author: the four sample files are imported', async () => {
    const run = author.getByRole('button', { name: `Import files (${FILES.length})` });
    // Chosen before hydration, the files would never reach the page's code.
    await expect(async () => {
      await author.getByLabel('Course files (.txt)').setInputFiles(FILES.map((name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(sample(name)) })));
      await expect(run).toBeVisible({ timeout: 2_000 });
    }).toPass(SETTLE);
    for (const name of FILES) await expect(author.getByRole('region', { name, exact: true })).toBeVisible();
    await run.click();
    await see(author.getByRole('status')).toHaveText(`Imported: ${FILES.length}.`);
  });

  test('author: everything is submitted, self-approved and published on the review page', async () => {
    await author.getByRole('link', { name: 'Review and publish' }).click();
    const steps = author.getByRole('navigation', { name: 'Next step' });
    for (const step of ['Submit for review', 'Approve'] as const) {
      await steps.getByRole('link', { name: step }).click();
      await runStep(step, VERSIONS);
      await stepResult(VERSIONS, 0);
      await see(author.getByText('Nothing here needs this step.')).toBeVisible();
    }

    await steps.getByRole('link', { name: 'Publish' }).click();
    const live = (count: number) =>
      expect(async () => {
        await postInternal(stack, 'jobs', 'content-publish');
        await expect(author.getByText(`Running: 0. Live: ${count}. Failed: 0.`)).toBeVisible();
      }).toPass(SETTLE);
    // An item publishes one version at a time, so the second language of the two lessons takes a second press.
    await runStep('Publish', VERSIONS);
    await stepResult(VERSIONS - 2, 2);
    await live(VERSIONS - 2);
    await runStep('Publish', 2);
    await stepResult(2, 0);
    await live(2);
    await see(author.getByText('Nothing here needs this step.')).toBeVisible();
  });

  test('student: a new student signs up and the dashboard leads to lesson 1.1, in English and in Swedish', async () => {
    await signUp(student, stack);
    // Two courses are live and none is started, so the next step is to choose one.
    await student.getByRole('region', { name: 'Study next' }).getByRole('link', { name: 'See the courses' }).click();
    await student.getByRole('link', { name: COURSE.en, exact: true }).click();
    const [en, sv] = [lesson('lesson-1.txt', 'en'), lesson('lesson-1.txt', 'sv')];
    await student.getByRole('link', { name: en.title }).click();
    await see(student.getByRole('heading', { level: 1, name: en.title })).toBeVisible();
    await see(student.getByText(en.intro)).toBeVisible();
    await see(student.getByRole('img', { name: /^Graph of y = / })).toBeVisible();
    await see(student.getByText('Step 1 of 4')).toBeVisible();

    const english = student.url();
    await student.goto(english.replace('/en/', '/sv/'));
    await see(student.getByRole('heading', { level: 1, name: sv.title })).toBeVisible();
    await see(student.getByText(sv.intro)).toBeVisible();
    await student.goto(english);
  });

  test('student: each exercise is graded, the first after a wrong answer, and shows its solution', async () => {
    expect(EXERCISES.map((q) => q.type)).toEqual(['mc', 'tf', 'numeric', 'symbolic']);
    await expect(async () => {
      await pump(stack);
      await student.reload();
      await expect(student.getByRole('region', { name: /^Exercise \d$/ })).toHaveCount(EXERCISES.length);
    }).toPass(SETTLE);
    for (const [i, q] of EXERCISES.entries()) {
      const exercise = student.getByRole('region', { name: `Exercise ${i + 1}`, exact: true });
      const check = exercise.getByRole('button', { name: 'Check answer' });
      // One wrong first answer: with two, the topic could count as weak, and practising it would come before lesson 1.2.
      if (q.type === 'mc') {
        await answer(exercise, q, q.options.find((o) => o !== q.key));
        await check.click();
        await see(exercise.getByText('Not correct · 0 / 1 points', { exact: true })).toBeVisible();
      }
      await answer(exercise, q);
      await check.click();
      await see(exercise.getByText('Correct · 1 / 1 points', { exact: true })).toBeVisible();
      await see(exercise).toContainText(q.solution);
    }
  });

  test('student: with lesson 1.1 done, the dashboard gives lesson 1.2 as the next step', async () => {
    await student.getByRole('button', { name: 'Mark as done' }).click();
    await see(student.getByText('Saved. 1 of 2 lessons done.')).toBeVisible();
    const { title } = lesson('lesson-2.txt', 'en');
    const next = student.getByRole('region', { name: 'Study next' });
    await expect(async () => {
      await pump(stack);
      await student.goto('/en/dashboard');
      await expect(next).toContainText(`Next lesson: ${title}`);
    }).toPass(SETTLE);
    await next.getByRole('link').click();
    await see(student.getByRole('heading', { level: 1, name: title })).toBeVisible();
  });

  test('student: the exam is taken, passed and explained, and stays under "Your exams"', async () => {
    const all = new RegExp(`^Question \\d of ${EXAM_QUESTIONS.length}$`);
    await student.goto('/en/exams');
    await student.getByRole('listitem').filter({ hasText: EXAM_TITLE }).getByRole('button', { name: 'Start exam' }).click();
    await see(student).toHaveURL(/\/en\/exams\/[0-9A-Z]{26}$/);
    await see(student.getByRole('region', { name: all })).toHaveCount(EXAM_QUESTIONS.length);
    // The order is random per attempt, so each question is found by its text.
    for (const q of EXAM_QUESTIONS) await answer(student.getByRole('region', { name: all }).filter({ hasText: q.stem }), q);
    await see(student.getByText('All answers saved')).toBeVisible();
    await student.getByRole('button', { name: 'Submit exam' }).click();
    await see(student).toHaveURL(/\/en\/exams\/[0-9A-Z]{26}\/result$/);
    const resultUrl = student.url();

    // The symbolic answer is graded from the queue, by the job pg_cron calls every 30 s.
    await expect(async () => {
      expect((await postInternal(stack, 'jobs', 'exams-symbolic')).status).toBe(200);
      await expect(student.getByText(`Score: ${EXAM_QUESTIONS.length} of ${EXAM_QUESTIONS.length}`)).toBeVisible();
    }).toPass(SETTLE);
    await see(student.getByText('Passed', { exact: true })).toBeVisible();
    await student.getByRole('button', { name: 'Show solutions' }).click();
    for (const q of EXAM_QUESTIONS) {
      const result = student.getByRole('listitem').filter({ hasText: q.stem });
      await see(result).toContainText('Graded · 1 / 1 points');
      await see(result).toContainText(q.solution);
    }

    await student.getByRole('link', { name: 'All exams' }).click();
    await student.getByRole('region', { name: 'Your exams' }).getByRole('link', { name: `See result: ${EXAM_TITLE}` }).click();
    await see(student).toHaveURL(resultUrl);
  });

  test('student: the dashboard shows progress and strengths, and the city shows the points', async () => {
    await expect(async () => {
      await pump(stack);
      await student.goto('/en/dashboard');
      await expect(student.getByRole('region', { name: 'Progress over time' })).toContainText('% mastery');
      await expect(student.getByRole('progressbar', { name: EXERCISES[0]?.topic ?? '', exact: true })).toBeVisible();
      await student.goto('/en/city');
      // gamification/engine/rules.ts: a lesson 10, an exercise 3, a passed exam 30, and 20 for each of two first-time achievements.
      await expect(student.getByText(`${10 + 3 * EXERCISES.length + 30 + 2 * 20} points in total`)).toBeVisible();
    }).toPass(SETTLE);
  });
});
