import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, type Locator, type Page } from '@playwright/test';
import { freshTotp, signInAdmin, takeOffline } from '../support/admin.js';
import { ADMIN_URL, SETTLE, WEB_URL, adminIsUp, hasLocalStack, localStack, postInternal, pump, webIsUp, type Stack } from '../support/stack.js';
import { createStudent, type Student } from '../support/student.js';
import { test } from '../support/test.js';
import { openLandmarks, openMore, see, signUp } from './journey.js';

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
  random: /\nRandom numbers:\n([\s\S]*?)\nAnswer key: /.exec(section)?.[1] ?? '',
  formulas: [...field(section, 'Question (en)').matchAll(/\$([^$]*)\$/g)].map((f) => f[1] ?? ''),
  stem: plain(field(section, 'Question (en)')),
  solution: plain(field(section, 'Solution (en)')),
});
type Question = ReturnType<typeof question>;

const lesson = (file: string, lang: 'en' | 'sv') => {
  const body = sections(file, `Body (${lang})`)[0] ?? '';
  return { title: field(sections(file, 'Lesson')[0] ?? '', `Title (${lang})`), intro: body.split('\n')[0] ?? '', formula: /^:::formula (.+)$/m.exec(body)?.[1] ?? '' };
};
const EXERCISES = sections('lesson-1.txt', 'Exercise').map(question);
const EXAM_QUESTIONS = sections('exam-questions.txt', 'Exam question').map(question);
const EXAM_TITLE = field(sections('exam.txt', 'Exam')[0] ?? '', 'Title (en)');
const LESSONS = ['lesson-1.txt', 'lesson-2.txt'];
const LINK = sections('lesson-2.txt', 'Topic')[0] ?? '';
/** The topics a student can practise, in English. */
const TOPICS = [...new Set(LESSONS.flatMap((file) => sections(file, 'Exercise')).flatMap((q) => field(q, 'Topics').split(';').map((t) => t.split(' / ')[1]?.trim() ?? '')))].sort();
/** One per lesson and language, one per question, and the exam. */
const VERSIONS = 2 * 2 + sections('lesson-1.txt', 'Exercise').length + sections('lesson-2.txt', 'Exercise').length + EXAM_QUESTIONS.length + 1;

/** The key for the numbers that this student got, read from the formulas on the page. */
async function keyOf(scope: Locator, q: Question): Promise<string> {
  if (!q.random) return q.key;
  await see(scope.locator('annotation').first()).toBeAttached();
  const shown = await scope.locator('annotation').allTextContents();
  const numbers: Record<string, number> = {};
  for (const formula of q.formulas) {
    const names = [...formula.matchAll(/\{\{(\w+)\}\}/g)].map((n) => n[1] ?? '');
    const written = new RegExp(`^${formula.split(/\{\{\w+\}\}/).map((t) => t.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('\\{(\\d+)\\}')}$`);
    const values = shown.map((tex) => written.exec(tex)).find((found) => found !== null);
    expect(values, `${formula} among ${shown.join(' ; ')}`).toBeDefined();
    names.forEach((name, i) => (numbers[name] = Number(values?.[i + 1])));
  }
  return String(runInNewContext(q.key.replaceAll('^', '**'), numbers));
}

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
      if (courseId) await takeOffline(stack, author, courseId);
    } finally {
      if (admin) await stack.sql('update admin.admins set disabled_at = now() where user_id = $1', [admin.userId]);
      if (others.length > 0) await stack.sql('update admin.admins set disabled_at = null where admin_id = any ($1)', [others]);
      await author?.close();
      await student?.close();
      await stack?.end();
    }
  });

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
    const run = author.getByRole('button', { name: `Import ${FILES.length} files` });
    // Chosen before hydration, the files would never reach the page's code.
    await expect(async () => {
      await author.getByLabel('Course files (.txt)').setInputFiles(FILES.map((name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(sample(name)) })));
      await expect(run).toBeVisible({ timeout: 2_000 });
    }).toPass(SETTLE);
    for (const name of FILES) await expect(author.getByRole('region', { name, exact: true })).toBeVisible();
    const random = EXAM_QUESTIONS.filter((q) => q.random);
    expect(random).toHaveLength(1);
    const questions = author.getByRole('region', { name: 'exam-questions.txt', exact: true });
    await questions.locator('summary').first().click();
    await questions.locator('summary', { hasText: 'Exam questions: ' }).click();
    await expect(questions.getByRole('row').filter({ hasText: random[0]?.stem ?? '' })).toContainText(random[0]?.random.split('\n')[0] ?? '');
    const link = author.getByRole('region', { name: 'lesson-2.txt', exact: true }).getByRole('listitem').filter({ hasText: 'builds on: ' });
    await author.getByRole('region', { name: 'lesson-2.txt', exact: true }).locator('summary').first().click();
    await author.getByRole('region', { name: 'lesson-2.txt', exact: true }).locator('summary', { hasText: 'builds on' }).click();
    await expect(link).toContainText(field(LINK, 'Topic'));
    await expect(link).toContainText(`builds on: ${field(LINK, 'Builds on')}`);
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

  test('author: the content page shows what a topic builds on', async () => {
    await author.goto('/content');
    const course = author.getByRole('region', { name: `${COURSE.en} / ${COURSE.sv}` }).first();
    await course.getByText(/^Topics \(\d+\)$/).click();
    const english = (name: string) => field(LINK, name).split(' / ')[1] ?? '';
    await see(course.getByRole('listitem').filter({ hasText: english('Topic') }).filter({ hasText: `Builds on: ${english('Builds on')} / ` })).toBeVisible();
  });

  test('student: a new student signs up and the dashboard leads to lesson 1.1, in English and in Swedish', async () => {
    await signUp(student, stack);
    // Two courses are live and none is started, so the next step is to choose one.
    await student.getByRole('region', { name: 'Choose a course' }).getByRole('link', { name: COURSE.en, exact: true }).click();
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
        // Closed until the student asks for it, with more than two options.
        await see(exercise.getByRole('button', { name: 'Show the solution' })).toBeVisible();
        await expect(exercise).not.toContainText(q.solution);
      }
      await answer(exercise, q);
      await check.click();
      await see(exercise.getByText('Correct · 1 / 1 points', { exact: true })).toBeVisible();
      await see(exercise).toContainText(q.solution);
    }
  });

  test('student: with lesson 1.1 done, the island page and the dashboard give lesson 1.2 as the next step', async () => {
    await student.getByRole('button', { name: 'Mark as done' }).click();
    await see(student.getByText('Saved. 1 of 2 lessons done.')).toBeVisible();
    const { title } = lesson('lesson-2.txt', 'en');
    const next = student.getByRole('region', { name: 'Study next' });
    await expect(async () => {
      await pump(stack);
      await student.goto('/en/island');
      await expect(next).toContainText(`Next lesson: ${title}`);
    }).toPass(SETTLE);
    await student.goto('/en/dashboard');
    const current = student.locator('[aria-current=step]');
    await see(current).toContainText(title);
    await current.click();
    await see(student.getByRole('heading', { level: 1, name: title })).toBeVisible();
  });

  test('student: the exam is taken, passed and explained, and stays under "Your exams"', async () => {
    const all = new RegExp(`^Question \\d of ${EXAM_QUESTIONS.length}$`);
    await student.goto('/en/exams');
    await student.getByRole('listitem').filter({ hasText: EXAM_TITLE }).getByRole('button', { name: 'Start exam' }).click();
    await see(student).toHaveURL(/\/en\/exams\/[0-9A-Z]{26}$/);
    await see(student.getByRole('region', { name: all })).toHaveCount(EXAM_QUESTIONS.length);
    // The order is random per attempt, so each question is found by its text.
    for (const q of EXAM_QUESTIONS) {
      const shown = student.getByRole('region', { name: all }).filter({ hasText: q.stem });
      await answer(shown, q, await keyOf(shown, q));
    }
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

  test('student: the dashboard shows the study day, the island page the strengths and the exam, and the progress page the XP', async () => {
    await expect(async () => {
      await pump(stack);
      await student.goto('/en/dashboard');
      await expect(student.locator('.qm-analytics-numbers > div').filter({ hasText: 'day streak' })).toHaveText('day streak1');
      // gamification/engine/rules.ts: a lesson 10, an exercise 3, a passed exam 30, 20 for each of two first-time achievements, a strong topic 15.
      const { items } = (await (await student.request.get('/api/adaptive/v1/mastery')).json()) as { items: { mastery: number }[] };
      const strong = items.filter((t) => t.mastery >= 0.7).length;
      await student.goto('/en/island');
      await openLandmarks(student);
      const landmarks = student.getByRole('region', { name: 'The island of this week' }).getByRole('listitem');
      await expect(landmarks.filter({ hasText: EXERCISES[0]?.topic ?? '' }).first()).toBeVisible();
      await expect(landmarks.filter({ hasText: 'Strong' })).toHaveCount(strong);
      await openMore(student);
      await expect(student.getByRole('region', { name: 'Exam results' })).toContainText('% in your latest exam, passed');
      await student.goto('/en/island/progress');
      await expect(student.getByRole('region', { name: 'The last year' })).toContainText(`XP${10 + 3 * EXERCISES.length + 30 + 2 * 20 + 15 * strong}Focus time`);
    }).toPass(SETTLE);
  });

  test('student: after the nightly job, the island page shows the study habits and mastery over time', async () => {
    // Only this job writes the series (README §5.6).
    expect((await postInternal(stack, 'jobs', 'adaptive-reconcile')).status).toBe(200);
    await student.goto('/en/island');
    await openMore(student);
    await see(student.getByRole('region', { name: 'What you unlock' })).toBeVisible();
    await see(student.getByRole('region', { name: 'Exam results' })).toBeVisible();
    await expect(student.getByRole('region', { name: 'Study habits' })).toHaveCount(0);
    // The page shows them from 10 first tries, or when the insights cannot be read, and this student has answered fewer.
    await student.route('**/api/adaptive/v1/insights', (route) => route.fulfill({ status: 503, json: { status: 503, code: 'MAINTENANCE' } }));
    try {
      await student.goto('/en/island');
      await openMore(student);
      await see(student.getByRole('region', { name: 'Study habits' })).toContainText('Streak, longest 1');
      const weeks = student.getByRole('region', { name: 'Focus time and mastery' });
      await weeks.getByText('Show as a table').click();
      await see(weeks.getByRole('table')).toContainText(/\d %/);
    } finally {
      await student.unroute('**/api/adaptive/v1/insights');
    }
  });

  // The steps below come last, so that nothing they do can change the points, streak and next lesson checked above.
  test('student: with every API down, the formula sheet opens from the course page and prints, in both languages', async () => {
    await student.route('**/api/**', (route) => route.abort());
    try {
      for (const [lang, sheet, print] of [
        ['en', 'Formula sheet', 'Print'],
        ['sv', 'Formelblad', 'Skriv ut'],
      ] as const) {
        await student.goto(`/${lang}/courses/${courseId}`);
        await student.getByRole('link', { name: sheet, exact: true }).click();
        await see(student.getByRole('heading', { level: 1, name: `${sheet}: ${COURSE[lang]}`, exact: true })).toBeVisible();
        const lessons = LESSONS.map((file) => lesson(file, lang));
        for (const { title, formula } of lessons) {
          const box = student.getByRole('region', { name: title, exact: true }).getByRole('figure', { name: formula, exact: true });
          await see(box).toBeVisible();
          await expect(box.locator('.katex').first()).toBeVisible();
          await expect(box.locator('.katex-error')).toHaveCount(0);
        }

        await student.evaluate(() => {
          window.print = () => document.documentElement.setAttribute('data-printed', '');
        });
        await student.getByRole('button', { name: print, exact: true }).click();
        await see(student.locator('html[data-printed]')).toHaveCount(1);

        // The second lesson: a link that always led to the first would pass otherwise.
        const title = lessons[1]?.title ?? '';
        await student.getByRole('link', { name: title, exact: true }).click();
        await see(student.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
      }
    } finally {
      await student.unroute('**/api/**');
    }
  });

  test('student: the course chosen for an exam date reaches the exam page, and stays when the title changes', async () => {
    const due = new Date();
    due.setDate(due.getDate() + 9);
    due.setHours(12, 0, 0, 0);
    /** Counted again for each look at the page, so a run over midnight passes. Rounded for a change to summer or winter time. */
    const daysLeft = () => Math.round((due.getTime() - new Date().setHours(12, 0, 0, 0)) / 86_400_000);
    const seeReadiness = async (title: string) => {
      const card = student.getByRole('region', { name: 'Exam readiness' });
      await expect(async () => {
        await student.goto('/en/exams');
        await expect(card.getByText(`${daysLeft()} days left`, { exact: true })).toBeVisible({ timeout: 15_000 });
      }).toPass(SETTLE);
      await expect(card).toContainText(title);
      const topics = card.locator(`a[href^="/en/practice/${courseId}/"]`);
      await see(topics).toHaveCount(TOPICS.length);
      expect((await topics.allTextContents()).sort()).toEqual(TOPICS);
      // Folded under "Change course", so the card does not ask for it.
      await expect(card.getByRole('combobox')).toHaveCount(0);
    };

    const [title, renamed] = ['Written exam', 'Resit in June'];
    await student.goto('/en/planner');
    const form = student.getByRole('region', { name: 'Add to planner' });
    await form.getByLabel('Type').selectOption({ label: 'Exam date' });
    await form.getByLabel('Title').fill(title);
    await form.getByLabel('Date and time').fill(`${due.toLocaleDateString('sv-SE')}T12:00`);
    await form.getByLabel('Course (optional)').selectOption({ label: COURSE.en });
    await form.getByRole('button', { name: 'Add', exact: true }).click();
    const items = student.getByRole('region', { name: 'Coming up' });
    await see(items.getByRole('button', { name: `Edit: ${title}` })).toBeVisible();
    await seeReadiness(title);

    await student.goto('/en/planner');
    await items.getByRole('button', { name: `Edit: ${title}` }).click();
    await see(items.getByLabel('Course (optional)')).toHaveValue(courseId);
    await items.getByLabel('Title').fill(renamed);
    await items.getByRole('button', { name: 'Save', exact: true }).click();
    await see(items.getByRole('button', { name: `Edit: ${renamed}` })).toBeVisible();
    await seeReadiness(renamed);
  });
});
