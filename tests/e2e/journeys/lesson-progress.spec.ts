import { expect, type Page } from '@playwright/test';
import { hasLocalStack, localStack, postInternal, pump, SETTLE, WEB_URL, webIsUp, type Stack } from '../support/stack.js';
import { test } from '../support/test.js';
import { COURSE, LESSON, see, signUp } from './journey.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');

/** Seeded by scripts/dev/seed.sql: "Derivatives", the other lesson of the course, on a topic of its own. */
const NEXT_LESSON = '01JDEVSEED1ESS0N2000000000';

// The consumers of `lesson.completed` in events.md §3. Analytics is left out: it stores nothing without analytics
// consent, which this student does not give.
test.describe('lesson progress: "Mark as done" reaches every consumer', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: Stack;
  let page: Page;
  let userId = '';
  let timeSpentSec = 0;

  // Uncompressed, so a fault in the gzip of large responses fails only the last test, which reads as the browser does.
  const get = async <T>(path: string) => (await (await page.request.get(path, { headers: { 'accept-encoding': 'identity' } })).json()) as T;
  /** What the student has after `points` points, the first-lesson achievement included; the study days stay at one. */
  const effects = async (points: number, lessons: string[]) =>
    expect(async () => {
      await pump(stack);
      expect(await get('/api/gamification/v1/points')).toMatchObject({ total: points });
      expect(await get('/api/gamification/v1/city')).toMatchObject({ population: points, buildPoints: points });
      expect(await get('/api/planner/v1/habits')).toMatchObject({ currentStreak: 1, longestStreak: 1 });
      expect(await get('/api/adaptive/v1/dashboard')).toMatchObject({ streak: { current: 1, longest: 1 }, studyHabits: { activeDaysLast30: 1 } });
      const { items } = await get<{ items: { type: string; id: string }[] }>('/api/adaptive/v1/recommendations');
      expect(items.filter((i) => i.type === 'lesson').map((i) => i.id)).toEqual(lessons);
    }).toPass(SETTLE);
  const completedEvents = () =>
    stack.sql<{ envelope: { meta: { eventId: string } } }>(
      "select envelope from content.outbox where detail_type = 'lesson.completed' and envelope -> 'data' ->> 'userId' = $1 and envelope -> 'data' ->> 'lessonId' = $2",
      [userId, LESSON],
    );

  test.beforeAll(async ({ browser }) => {
    test.skip(!(await webIsUp()), 'needs pnpm dev start: the student app does not answer on 127.0.0.1:3000');
    stack = localStack();
    // Recommendations are ranked when the lesson is completed, so adaptive must know both lessons by then.
    await expect(async () => {
      await postInternal(stack, 'jobs', 'content-publish');
      await pump(stack, ['adaptive']);
      expect(await stack.sql('select 1 from adaptive.topic_items where item_id = any ($1)', [[LESSON, NEXT_LESSON]])).toHaveLength(2);
    }).toPass(SETTLE);
    page = await browser.newPage({ baseURL: WEB_URL });
    await signUp(page, stack);
    userId = (await get<{ userId: string }>('/api/profile/v1/me')).userId;
  });
  test.afterAll(async () => {
    await page?.close();
    await stack?.end();
  });

  test('the student marks a lesson as done, and it stays done after a reload', async () => {
    await page.goto(`/en/courses/${COURSE}/lessons/${LESSON}`);
    const markDone = page.getByRole('button', { name: 'Mark as done' });
    await see(markDone).toBeVisible();
    // The page counts whole visible seconds from when the button appears; a session needs at least one.
    await page.waitForFunction((since) => performance.now() - since > 1_500, await page.evaluate(() => performance.now()));
    const put = page.waitForRequest((req) => req.method() === 'PUT' && req.url().endsWith(`/api/content/v1/progress/lessons/${LESSON}`));
    await markDone.click();
    ({ timeSpentSec } = (await put).postDataJSON() as { timeSpentSec: number });
    expect(timeSpentSec).toBeGreaterThan(0);
    await see(page.getByText('Saved. 1 of 2 lessons done.')).toBeVisible();
    await page.reload();
    await see(page.getByRole('button', { name: 'Lesson done' })).toBeVisible();
    for (const path of [`/en/courses/${COURSE}`, '/en/courses']) {
      await page.goto(path);
      await see(page.getByText('1 of 2 lessons done')).toBeVisible();
    }
  });

  test('points, city, study day, streak and recommendations follow', async () => {
    // 10 for the lesson and 20 for the first-lesson achievement (gamification/engine/rules.ts).
    await effects(30, [NEXT_LESSON]);
    expect((await get<{ bySource: { source: string; points: number }[] }>('/api/gamification/v1/points')).bySource).toEqual(
      expect.arrayContaining([{ source: 'lesson.completed', points: 10 }, { source: 'achievement.unlocked', points: 20 }]),
    );
    expect(await stack.sql('select sessions, active_seconds from adaptive.habits where user_id = $1', [userId])).toEqual([{ sessions: 1, active_seconds: timeSpentSec }]);
  });

  test('completing it again emits no second event, and a second event would pay nothing', async () => {
    const status = await page.evaluate(
      async (path) => (await fetch(path, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{"status":"completed","timeSpentSec":60}' })).status,
      `/api/content/v1/progress/lessons/${LESSON}`,
    );
    expect(status).toBe(200);
    const events = await completedEvents();
    expect(events).toHaveLength(1);

    // The same completion under a new event ID, so only the rule "a lesson pays once" can stop it.
    const [again] = await stack.sql<{ id: string }>(
      `with e as (select profile.new_ulid() as id)
       select id, pgmq.send('gamification_events', jsonb_set($1::jsonb, '{meta,eventId}', to_jsonb(id))) from e`,
      [JSON.stringify(events[0]?.envelope)],
    );
    await expect(async () => {
      await pump(stack, ['gamification']);
      expect(await stack.sql('select 1 from gamification.processed_events where event_id = $1', [again?.id])).toHaveLength(1);
    }).toPass(SETTLE);
    await effects(30, [NEXT_LESSON]);
  });

  test('the last lesson, in Swedish: the course is done and no lesson is recommended', async () => {
    await page.goto(`/sv/courses/${COURSE}/lessons/${NEXT_LESSON}`);
    await page.getByRole('button', { name: 'Markera som klar' }).click();
    await see(page.getByText('Sparat. 2 av 2 lektioner klara.')).toBeVisible();
    await see(page.getByRole('button', { name: 'Lektionen är klar' })).toBeVisible();
    await effects(40, []);
  });

  test('the city and planner pages show the points and the streak', async () => {
    await page.goto('/en/city');
    await see(page.getByText('40 points in total')).toBeVisible();
    await page.goto('/en/planner');
    await see(page.getByText('1 days in a row (longest 1)')).toBeVisible();
  });
});
