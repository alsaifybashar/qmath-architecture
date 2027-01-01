import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { expect, type Locator, type Page } from '@playwright/test';
import { buildClientConfig, s3ClientConfigPublisher } from '@qmath/modules/admin';
import { postInternal, pump, SETTLE, WEB_URL, type Stack } from '../support/stack.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));

/** Seeded by scripts/dev/seed.sql: the free course, its lesson "Limits" and that lesson's numeric exercise (answer 7). */
export const COURSE = '01JDEVSEEDC0VRSE0000000000';
export const COURSE_TITLE = 'Demo calculus (local)';
export const LESSON = '01JDEVSEED1ESS0N1000000000';
/** The other seeded lesson, "Derivatives": exercise 1 is true/false (false), exercise 2 symbolic (2*x). */
export const NEXT_LESSON = '01JDEVSEED1ESS0N2000000000';
export const LIMITS_TOPIC = '01JDEVSEEDT0P1C10000000000';
const REVIEWER = '01JDEVSEEDREV1EWER00000000';
/** The examQuestion item of each seeded exercise: numeric, mc, tf and symbolic. */
const EXAM_QUESTIONS = [
  ['01JE2EEXAMQ000000000000000', '01JDEVSEEDEXERC1SE10000000'],
  ['01JE2EEXAMQ200000000000000', '01JDEVSEEDEXERC1SE20000000'],
  ['01JE2EEXAMQ300000000000000', '01JDEVSEEDEXERC1SE30000000'],
  ['01JE2EEXAMQ400000000000000', '01JDEVSEEDEXERC1SE40000000'],
] as const;
const TEMPLATE = '01JE2EEXAMT000000000000000';
const MIXED_TEMPLATE = '01JE2EEXAMT200000000000000';
export const EXAM_TITLE = 'Limits check (e2e)';
/** Draws all four questions, in a random order per attempt. */
export const MIXED_EXAM_TITLE = 'All question types (e2e)';

/** For UI assertions: generous, because CI runners are slow. */
export const see = expect.configure({ timeout: 60_000 });

/** The dashboard's insights keep the reviews, the exam results and the habits behind one closed line (ADR-0063, ADR-0068); this opens it. */
export const openMore = (page: Page) => page.getByText('Statistics, topics and habits').click();

/** The list of this week's landmarks. Without WebGL the page has opened it already. */
export const openLandmarks = (page: Page) =>
  expect(async () => {
    const list = page.locator('details.qm-isle-marks');
    if ((await list.getAttribute('open', { timeout: 15_000 })) === null) await list.locator('summary').click();
    await expect(list).toHaveAttribute('open', { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });

/**
 * Two free exams, "Limits check (e2e)" with the numeric question and "All question types (e2e)" with all four: an
 * examQuestion item on each seeded question, published through the content publisher like a CMS publish, and the
 * templates. They stay in the local database on purpose: fixed IDs make a re-run reuse them.
 * shortcut: the templates are written into exams directly; publish them through content when the full-chain test
 * makes its exam in the CMS.
 */
export async function publishExam(stack: Stack): Promise<void> {
  await stack.sql(`
    insert into content.items (id, course_id, item_type, question_id, topic_ids, created_by)
    select v.item, e.course_id, 'examQuestion', e.question_id, e.topic_ids, e.created_by
      from (values ${EXAM_QUESTIONS.map(([item, exercise]) => `('${item}', '${exercise}')`).join(', ')}) as v(item, exercise)
      join content.items e on e.id = v.exercise
    on conflict do nothing;
    insert into exams.templates (template_id, course_id, version, title, duration_sec, question_count, pass_ratio, selection)
    values ('${TEMPLATE}', '${COURSE}', 1, '{"en": "${EXAM_TITLE}", "sv": "Gränsvärden (e2e)"}', 600, 1, 0.5, '{"types": ["numeric"]}'),
           ('${MIXED_TEMPLATE}', '${COURSE}', 1, '{"en": "${MIXED_EXAM_TITLE}", "sv": "Alla frågetyper (e2e)"}', 600, ${EXAM_QUESTIONS.length}, 0.5, '{}')
    on conflict (template_id) do update set selection = excluded.selection;
  `);
  // The exercises too: exams grades them from the same bank.
  await publishItems(stack, EXAM_QUESTIONS.map(([item]) => item), EXAM_QUESTIONS.flat());
}

/** Approves version 1 of the exam questions `ids` and publishes it, then waits until exams has every item of `expected`. */
async function publishItems(stack: Stack, ids: string[], expected: string[]): Promise<void> {
  const items = ids.map((id) => `'${id}'`).join(', ');
  await stack.sql(`
    insert into content.item_versions (item_id, version, locale, status, body, author_id, reviewer_id, reviewed_at)
    select i.id, 1, l.locale, 'approved', jsonb_build_object('markdown', q.stem ->> l.locale), i.created_by, '${REVIEWER}', now()
      from content.items i join content.questions q on q.question_id = i.question_id and q.version = 1,
           unnest(array['en', 'sv']) as l(locale)
     where i.id in (${items})
    on conflict do nothing;
    with jobs as (
      insert into content.publish_jobs (id, item_id, version, requested_by)
      select admin.new_ulid(), id, 1, created_by from content.items i
       where id in (${items}) and not exists (select 1 from content.publish_jobs j where j.item_id = i.id and j.version = 1)
      returning id
    )
    select pgmq.send('content_publish', jsonb_build_object('jobId', id)) from jobs;
  `);
  await expect(async () => {
    await postInternal(stack, 'jobs', 'content-publish');
    await pump(stack, ['exams']);
    expect(await stack.sql('select 1 from exams.question_bank where item_id = any ($1) and unpublished_at is null', [expected])).toHaveLength(expected.length);
  }).toPass(SETTLE);
}

const RANDOM_COURSE = '01JE2ERAND0MC0VRSE00000000';
const RANDOM_QUESTION = '01JE2ERAND0MQ0000000000000';
const RANDOM_EXERCISE = '01JE2ERAND0MQ1000000000000';
/** No other exercise has it, so no practice or review of another journey draws this one. */
const RANDOM_TOPIC = '01JE2ERAND0MT0P1C000000000';
export const RANDOM_EXAM_TITLE = 'Random numbers (e2e)';

/**
 * A free exam of one question with random numbers, as an author writes it: "Compute {{a}} * {{b}} + 1." It has a course
 * of its own, so the other exams never draw the question.
 */
export async function publishRandomExam(stack: Stack): Promise<void> {
  const text = (en: string, sv: string) => JSON.stringify({ en, sv });
  await stack.sql(
    `with author as (select created_by from content.courses where id = '${COURSE}'),
          course as (insert into content.courses (id, slug, title, created_by)
            select '${RANDOM_COURSE}', 'e2e-random-numbers', '{"en": "Random numbers (e2e)", "sv": "Slumptal (e2e)"}', created_by from author on conflict do nothing),
          question as (insert into content.questions (question_id, version, type, stem, answer_key, solution, variables, author_id)
            select '${RANDOM_QUESTION}', 1, 'numeric', $1::jsonb, '"a*b + 1"', $2::jsonb, $3::jsonb, created_by from author on conflict do nothing)
     select 1`,
    [
      text('Compute ${{a}} \\cdot {{b}} + 1$.', 'Beräkna ${{a}} \\cdot {{b}} + 1$.'),
      text('The answer is ${{a*b + 1}}$.', 'Svaret är ${{a*b + 1}}$.'),
      JSON.stringify([{ name: 'a', min: 2, max: 40, step: 1 }, { name: 'b', min: -40, max: 40, step: 1, exclude: [-1, 0, 1] }]),
    ],
  );
  await stack.sql(`
    insert into content.items (id, course_id, item_type, question_id, topic_ids, created_by)
    select '${RANDOM_QUESTION}', id, 'examQuestion', '${RANDOM_QUESTION}', array['${LIMITS_TOPIC}'], created_by from content.courses where id = '${RANDOM_COURSE}'
    on conflict do nothing;
    insert into exams.templates (template_id, course_id, version, title, duration_sec, question_count, pass_ratio, selection)
    values ('01JE2ERAND0MT0000000000000', '${RANDOM_COURSE}', 1, '{"en": "${RANDOM_EXAM_TITLE}", "sv": "Slumptal (e2e)"}', 600, 1, 0.5, '{}')
    on conflict do nothing;
  `);
  await publishItems(stack, [RANDOM_QUESTION], [RANDOM_QUESTION]);
}

/** The same question as an exercise of the seeded lesson "Derivatives", after its other exercises. */
export async function publishRandomExercise(stack: Stack): Promise<void> {
  await stack.sql(`
    insert into content.items (id, course_id, item_type, question_id, topic_ids, created_by)
    select '${RANDOM_EXERCISE}', '${COURSE}', 'exercise', '${RANDOM_QUESTION}', array['${RANDOM_TOPIC}'], created_by from content.courses where id = '${COURSE}'
    on conflict do nothing;
    insert into content.item_versions (item_id, version, locale, status, body, author_id, reviewer_id, reviewed_at)
    select '${RANDOM_EXERCISE}', 1, l.locale, 'approved',
           jsonb_build_object('type', 'numeric', 'stem', '', 'randomNumbers', true, 'lessonId', '${NEXT_LESSON}', 'position', 99, 'markdown', q.stem ->> l.locale), q.author_id, '${REVIEWER}', now()
      from content.questions q, unnest(array['en', 'sv']) as l(locale)
     where q.question_id = '${RANDOM_QUESTION}' and q.version = 1
    on conflict do nothing;
  `);
  await publishItems(stack, [RANDOM_EXERCISE], [RANDOM_EXERCISE]);
}

/** The local mail catcher, where Auth sends the sign-up confirmation. Loopback only, like the rest of the stack. */
function mailpitUrl(): string {
  const status = parseEnv(
    execFileSync('pnpm', ['exec', 'supabase', '--workdir', '.local-dev', 'status', '-o', 'env'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }),
  );
  const url = status['MAILPIT_URL'];
  if (url === undefined || new URL(url).hostname !== '127.0.0.1') throw new Error('supabase status has no local MAILPIT_URL');
  return url;
}

async function confirmLink(mailpit: string, email: string): Promise<string | undefined> {
  const found = (await (await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`)).json()) as { messages: { ID: string }[] };
  const id = found.messages[0]?.ID;
  if (id === undefined) return undefined;
  const message = (await (await fetch(`${mailpit}/api/v1/message/${id}`)).json()) as { Text: string };
  return /http:\/\/127\.0\.0\.1:\d+\/auth\/v1\/verify\?\S+/.exec(message.Text)?.[0];
}

/** The link in the newest mail to `email`, once Auth has sent it. */
export async function emailedLink(email: string): Promise<string> {
  const mailpit = mailpitUrl();
  let link: string | undefined;
  await expect.poll(async () => (link = await confirmLink(mailpit, email)), SETTLE).toBeDefined();
  return link ?? '';
}

/**
 * From the open sign-up page: signs a new synthetic student up and opens the confirmation link, which leaves `page`
 * signed in on the dashboard after skipping optional MFA. Returns the final URL. The address is on the notifications suppression list
 * first, so no email for it reaches the provider. The students stay on purpose (three per run, each with a random
 * address), so a re-run never collides with them.
 */
export async function register(page: Page, stack: Stack): Promise<string> {
  const email = `e2e-${randomUUID()}@qmath.test`;
  await stack.sql(
    `insert into notifications.suppressions (suppression_id, address_sha256, reason)
     values (profile.new_ulid(), sha256(convert_to(lower(trim($1)), 'UTF8')), 'complaint')`,
    [email],
  );
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('First name').fill('Test');
  await page.getByLabel('Last name').fill('Student');
  await page.getByLabel('Date of birth').fill('2004-02-29');
  const password = randomBytes(24).toString('base64url');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Repeat password').fill('something else');
  await see(page.getByText('The passwords do not match')).toBeVisible();
  await page.getByLabel('Repeat password').fill(password);
  await see(page.getByText('The passwords match')).toBeVisible();
  await page.getByLabel('University').fill('Linköpings universitet');
  await page.getByLabel('Year of study').selectOption('2');
  await page.getByLabel('Programme').fill('Applied Physics');
  await page.getByRole('button', { name: 'Create account' }).click();
  await see(page).toHaveURL(/\/en\/check-email$/);
  await see(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();

  await page.goto(await emailedLink(email));
  await see(page).toHaveURL(/\/en\/setup-mfa\?next=/);
  await page.getByRole('link', { name: 'Skip for now' }).click();
  await see(page).toHaveURL(/\/en\/dashboard$/);
  return page.url();
}

/** Closes the consent banner, which covers the page bottom, and waits until the profile module has recorded the choice. */
export async function consentEssentialOnly(page: Page): Promise<void> {
  const saved = page.waitForResponse((res) => res.url().endsWith('/api/profile/v1/me/consent') && res.request().method() === 'PUT');
  await page.getByRole('button', { name: 'Essential only' }).click();
  expect((await saved).status()).toBe(200);
}

/** Signs a new student up from the sign-up page (`register`), with only essential data consented. Returns where the link landed. */
export async function signUp(page: Page, stack: Stack): Promise<string> {
  await page.goto('/en/sign-up');
  const landed = await register(page, stack);
  await page.goto('/en/dashboard');
  await consentEssentialOnly(page);
  return landed;
}

/** From the course list → the seeded course → "Limits", answering its numeric exercise: the lesson is static, the exercise is graded by exams. */
export async function lessonWithExercise(page: Page): Promise<void> {
  await page.locator(`a[href="/en/courses/${COURSE}"]`).click();
  await page.locator(`a[href="/en/courses/${COURSE}/lessons/${LESSON}"]`).click();
  await see(page.getByRole('heading', { level: 1, name: 'Limits' })).toBeVisible();
  const exercise = page.getByRole('region', { name: 'Exercise 1' });
  await exercise.getByLabel('Your answer').fill('7');
  await exercise.getByRole('button', { name: 'Check answer' }).click();
  await see(exercise.getByText('Correct · 1 / 1 points')).toBeVisible();
}

/** One widget of each type, as an author writes them. */
export const WIDGETS = [
  { type: 'graph', fn: 'a*x^2', sliders: [{ name: 'a', min: 1, max: 3 }], caption: 'A parabola $ax^2$' },
  { type: 'surface', fn: 'x*y' },
  { type: 'steps', steps: ['First $x$', 'Then $x^2$'] },
  { type: 'tangent', fn: 'x^2', at: 1 },
  { type: 'area', fn: 'x^2', from: 0, to: 2 },
  { type: 'matrix', matrix: [[2, 1], [0, 1]] },
];

/** Moves one slider of the widget that shows `before`, and checks that its text becomes `after`. */
async function moveSlider(page: Page, slider: RegExp, value: string, before: RegExp, after: string): Promise<void> {
  const values = page.getByRole('figure').getByRole('status');
  const widget = page.getByRole('figure').filter({ has: page.getByRole('status').filter({ hasText: before }) });
  await widget.getByLabel(slider).fill(value);
  await see(values.filter({ hasText: after })).toBeVisible();
}

/** Uses each of `WIDGETS` once, in the student app or in the CMS preview. */
export async function useWidgets(page: Page): Promise<void> {
  await see(page.getByRole('img', { name: 'Graph of y = a*x^2' })).toBeVisible();
  await page.getByRole('slider').first().fill('2');
  await see(page.getByRole('img', { name: 'Surface z = x*y' })).toBeVisible();
  await page.getByRole('button', { name: 'Play' }).click();
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('button', { name: 'Next step' }).click();
  await see(page.getByText('Step 2 of 2')).toBeVisible();
  // The value is the slider's position: its 70th stop is x = 2, its 60th is a = 3.
  await moveSlider(page, /^x =/, '70', /^Point \(1, 1\)/, 'Point (2, 4). Slope of the tangent: 4.');
  await moveSlider(page, /^Rectangles n =/, '2', /4 rectangles/, 'Area between the curve and the x-axis from 0 to 2, 2 rectangles. Sum: 2.5.');
  await moveSlider(page, /^a =/, '60', /Determinant: 2\.$/, 'e₁ = (1, 0) → (3, 0), e₂ = (0, 1) → (1, 1). Determinant: 3.');
}

/** The QR code drew: an image the CSP blocks has no size. */
export const seeQrCode = (page: Page) =>
  see.poll(() => page.getByRole('img', { name: /^QR code/ }).evaluate((img) => (img as { naturalWidth?: number }).naturalWidth ?? 0)).toBeGreaterThan(0);

/** From the exam list → the e2e exam → one numeric answer → submit → a graded result. */
export async function examToResult(page: Page): Promise<void> {
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('listitem').filter({ hasText: EXAM_TITLE }).getByRole('button', { name: 'Start exam' }).click();
  await see(page).toHaveURL(/\/en\/exams\/[0-9A-Z]{26}$/);
  await page.getByLabel('Your answer').fill('7');
  await see(page.getByText('All answers saved')).toBeVisible();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Submit exam' }).click();
  await see(page).toHaveURL(/\/en\/exams\/[0-9A-Z]{26}\/result$/);
  await see(page.getByText('Score: 1 of 1')).toBeVisible();
  await see(page.getByText('Passed', { exact: true })).toBeVisible();
}

type Flags = Parameters<typeof buildClientConfig>[0];
type Maintenance = Parameters<typeof buildClientConfig>[1];

/** Publishes client.json as the admin plane does. */
async function publishClientConfig(stack: Stack, maintenance: Maintenance): Promise<void> {
  const flags = await stack.sql<Flags[number]>('select * from admin.flags');
  await s3ClientConfigPublisher(stack.web, undefined, (entry) => {
    throw new Error(`client.json not published: ${String(entry['msg'])}`);
  })(buildClientConfig(flags, maintenance), randomUUID());
}

/** The maintenance check runs before authentication: 503 while on, 401 without a session while off. Routes cache it 30 s. */
const tutorAnswers = (status: number) => expect.poll(async () => (await fetch(`${WEB_URL}/api/tutor/v1/quota`)).status, SETTLE).toBe(status);

/**
 * Puts the tutor in maintenance in the two places the admin plane's change reaches (README §4.5): the tutor's own copy,
 * which `config.deployed` writes and the tutor routes read, and client.json, which the student shell reads. The admin
 * rows are not changed. Returns a function that puts both back exactly as they were found.
 */
export async function disableTutor(stack: Stack): Promise<() => Promise<void>> {
  if (new URL(stack.web['SUPABASE_S3_ENDPOINT'] ?? 'x:').hostname !== '127.0.0.1') throw new Error('SUPABASE_S3_ENDPOINT is not the local stack');
  const [before] = await stack.sql<{ row: { enabled: boolean } }>("select to_jsonb(s) as row from tutor.maintenance_state s where module = 'tutor'");
  const admin = await stack.sql<Maintenance[number]>('select * from admin.maintenance');
  const restore = async () => {
    await (before === undefined
      ? stack.sql("delete from tutor.maintenance_state where module = 'tutor'")
      : stack.sql(
          `insert into tutor.maintenance_state select * from jsonb_populate_record(null::tutor.maintenance_state, $1)
           on conflict (module) do update set enabled = excluded.enabled, version = excluded.version,
             event_time = excluded.event_time, updated_at = excluded.updated_at`,
          [before.row],
        ));
    await publishClientConfig(stack, admin);
    await tutorAnswers(before?.row.enabled ? 503 : 401);
  };

  try {
    await stack.sql(
      `insert into tutor.maintenance_state (module, enabled, version, event_time) values ('tutor', true, 'e2e', now())
       on conflict (module) do update set enabled = true, version = excluded.version, event_time = excluded.event_time, updated_at = now()`,
    );
    await publishClientConfig(stack, [...admin.filter((m) => m.module !== 'tutor'), { module: 'tutor', enabled: true } as Maintenance[number]]);
    await tutorAnswers(503);
  } catch (error) {
    // A half-made change would otherwise stay, and the next run would save it as the state to restore.
    await restore().catch(() => undefined);
    throw error;
  }
  return restore;
}

/** A set shows one exercise at a time: goes on until the one with `text` is on screen. */
export async function exerciseInSet(page: Page, text: string): Promise<Locator> {
  const shown = page.getByRole('region', { name: /^Exercise \d+$/ });
  await see(shown).toHaveCount(1);
  const wanted = shown.filter({ hasText: text });
  for (let i = 0; i < 5 && (await wanted.count()) === 0; i++) await page.getByRole('button', { name: /^(Skip|Continue)$/ }).click();
  await see(wanted).toBeVisible();
  return wanted;
}
