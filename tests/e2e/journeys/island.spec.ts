import { expect, type Page } from '@playwright/test';
import { hasLocalStack, localStack, postInternal, pump, SETTLE, WEB_URL, webIsUp, type Stack } from '../support/stack.js';
import { test } from '../support/test.js';
import { COURSE, exerciseInSet, lessonWithExercise, LIMITS_TOPIC, openLandmarks, openMore, see, signUp } from './journey.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');

const EXERCISES = ['01JDEVSEEDEXERC1SE10000000', '01JDEVSEEDEXERC1SE20000000'];

test.describe('the island of the week (ADR-0059)', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: Stack;
  let page: Page;
  let userId = '';
  const timer = () => page.getByRole('region', { name: 'Focus timer' });

  /** In the module's own copy, which its routes read for up to 30 s (README §4.5). They check it before the session: 503 or 401. */
  const setMaintenance = async (enabled: boolean) => {
    await stack.sql(
      `insert into gamification.maintenance_state (module, enabled, version, event_time) values ('gamification', $1, 'e2e', now())
       on conflict (module) do update set enabled = excluded.enabled, version = excluded.version, event_time = excluded.event_time, updated_at = now()`,
      [enabled],
    );
    await expect.poll(async () => (await fetch(`${WEB_URL}/api/gamification/v1/island`)).status, SETTLE).toBe(enabled ? 503 : 401);
  };

  test.beforeAll(async ({ browser }) => {
    test.skip(!(await webIsUp()), 'needs pnpm dev start: the student app does not answer on 127.0.0.1:3000');
    stack = localStack();
    await expect(async () => {
      await postInternal(stack, 'jobs', 'content-publish');
      await pump(stack, ['exams']);
      expect(await stack.sql('select 1 from exams.question_bank where item_id = any ($1) and unpublished_at is null', [EXERCISES])).toHaveLength(EXERCISES.length);
    }).toPass(SETTLE);
    page = await browser.newPage({ baseURL: WEB_URL });
    await signUp(page, stack);
    userId = ((await (await page.request.get('/api/profile/v1/me')).json()) as { userId: string }).userId;
  });
  test.afterAll(async () => {
    await setMaintenance(false).catch(() => undefined);
    await page?.close();
    await stack?.end();
  });

  test('the menu leads to it, and so does an old link to the city', async () => {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Island', exact: true }).click();
    await see(page).toHaveURL(/\/en\/island$/);
    await see(page.getByRole('region', { name: 'Next on your island' })).toContainText('You have no XP this week yet.');
    for (const [locale, heading] of [['sv', 'Din ö'], ['en', 'Your island']] as const) {
      await page.goto(`/${locale}/city`);
      await see(page).toHaveURL(`/${locale}/island`);
      await see(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    }
  });

  test('a correct answer makes the island grow', async () => {
    await page.goto('/en/courses');
    await lessonWithExercise(page);
    const landmark = page.locator('details.qm-isle-marks').getByRole('listitem').filter({ hasText: 'Limits' });
    await expect(async () => {
      await pump(stack, ['gamification']);
      await page.goto('/en/island');
      await expect(page.getByText('Landmarks this week (1)')).toBeVisible({ timeout: 15_000 });
      await openLandmarks(page);
      await expect(landmark).toContainText('3 XP', { timeout: 15_000 });
    }).toPass(SETTLE);
    await see(page.getByText('3 / 40 XP to level 2')).toBeVisible();
    await see(landmark.getByRole('link', { name: 'Practise: Limits' })).toHaveAttribute('href', `/en/practice/${COURSE}/${LIMITS_TOPIC}`);
    // Choosing it moves nothing, so a second click hits the same name.
    const name = landmark.getByRole('button', { name: 'Limits' });
    await see(page.getByRole('heading', { name: 'How far you have come' })).toBeVisible();
    const before = await landmark.evaluate((row) => row.getBoundingClientRect().top + window.scrollY);
    await name.click();
    await see(name).toHaveAttribute('aria-pressed', 'true');
    expect(await landmark.evaluate((row) => row.getBoundingClientRect().top + window.scrollY)).toBe(before);
  });

  test('the island of the dashboard can be paused on a phone', async () => {
    const size = page.viewportSize() ?? { width: 1280, height: 720 };
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/en/dashboard');
    const pause = page.getByRole('button', { name: 'Pause the movement' });
    // A real click: nothing may lie over the button.
    await pause.click();
    await see(pause).toHaveAttribute('aria-pressed', 'true');
    await pause.click();
    await see(pause).toHaveAttribute('aria-pressed', 'false');
    await page.setViewportSize(size);
    await page.goto('/en/island');
  });

  test('a focus session goes on after a reload, until the student ends it', async () => {
    await timer().getByRole('button', { name: 'Start' }).click();
    await see(timer().getByRole('timer')).toHaveText(/^24:\d\d$/);
    await page.reload();
    await see(timer().getByRole('timer')).toHaveText(/^2[34]:\d\d$/);
    // On a phone the clock is on the first screen when the page opens.
    const size = page.viewportSize() ?? { width: 1280, height: 720 };
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/en/island');
    await see(timer().getByRole('timer')).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    const clock = (await timer().getByRole('timer').boundingBox()) ?? { y: NaN, height: NaN };
    expect(clock.y + clock.height).toBeLessThan((await page.locator('.qm-app-nav').boundingBox())?.y ?? NaN);
    await page.setViewportSize(size);
    await timer().getByRole('button', { name: 'End now' }).click();
    await see(timer().getByText(/^Session finished: \d min gave 0 XP\.$/)).toBeVisible();
    await page.reload();
    await see(timer().getByRole('button', { name: 'Start' })).toBeVisible();
  });

  test('the review of last week leads to its island on the map, and waits only once', async () => {
    // The clock is never faked: the student gets an island of the week before instead.
    const [last] = await stack.sql<{ week: string }>(
      `with w as (select date_trunc('week', now() at time zone 'Europe/Stockholm')::date - 7 as week),
            l as (insert into gamification.ledger (entry_id, user_id, source_event_id, source, points, earned_on, topic_ids)
                  select profile.new_ulid(), $1, 'e2e-' || $1, 'exercise.attempted', 3, week, array[$2] from w)
       insert into gamification.islands (user_id, week_start, biome, xp, xp_per_level) select $1, week, 'autumn', 3, 40 from w
       returning to_char(week_start, 'YYYY-MM-DD') as week`,
      [userId, LIMITS_TOPIC],
    );
    await page.goto('/en/island');
    await page.getByRole('link', { name: 'Open the week in review' }).click();
    await see(page).toHaveURL(`/en/island/review/${last?.week}`);
    const step = page.locator('h2#review-step');
    await see(step).toHaveText('Your island is finished');
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${width} px`).toBeLessThanOrEqual(0);
    }
    // The card is as wide as the page.
    const [card, content] = await Promise.all(['#qm-content .qm-card', '#qm-content'].map((part) => page.locator(part).boundingBox()));
    expect(card?.width).toBe(content?.width);
    await page.getByRole('button', { name: 'Next' }).focus();
    await page.keyboard.press('Enter');
    await see(page.getByText('1 solved exercise')).toBeVisible();
    await see(step).toHaveText('What you did');
    await see(step).toBeFocused();
    const saved = page.waitForResponse((res) => res.url().endsWith(`/islands/${last?.week}/review`));
    await page.getByRole('button', { name: 'Next' }).click();
    expect((await saved).status()).toBe(204);
    await page.getByRole('link', { name: 'To the map' }).click();
    await see(page).toHaveURL(/\/en\/island\/map$/);
    await see(page.locator(`main a[href="/en/island/review/${last?.week}"]`)).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 720 });

    // The same way back at the top of the three pages, and only there.
    for (const path of ['progress', 'map', `review/${last?.week}`]) {
      await page.goto(`/en/island/${path}`);
      await see(page.locator('#qm-content > .qm-back + h1')).toBeVisible();
      await see(page.getByRole('main').getByRole('link', { name: 'Back to your island' })).toHaveCount(1);
    }
    await page.getByRole('link', { name: 'Back to your island' }).click();
    await see(page).toHaveURL(/\/en\/island$/);

    await page.goto('/en/island');
    await see(page.getByRole('link', { name: 'Your islands' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open the week in review' })).toHaveCount(0);
  });

  // The rules need more answers than a journey can give, so the browser gets the answer of the route instead (ADR-0063).
  const levels = ['easy', 'medium', 'hard'].map((difficulty) => ({ difficulty, firstTries: 40, right: 26, groups: [{ until: '2026-12-10', right: 11 }, { until: '2026-12-20', right: 15 }] }));
  const insights = {
    answersAvailable: true,
    findings: [
      { code: 'TOO_FAST', kind: 'claim', now: 0.31, other: 0.58, answers: 188, exerciseIds: EXERCISES },
      { code: 'HINTS', kind: 'claim', withHint: 26, right: 50, topicId: LIMITS_TOPIC },
    ],
    firstTries: 120,
    levels,
    mistakes: { open: 4, repaired: 7 },
    reviewToday: [],
    topics: [
      { topicId: LIMITS_TOPIC, mastery: 0.2, reviewOn: '2026-12-01', lastPractisedOn: '2026-11-20', answers: 14, firstTries: 12, right: 5, rightWithHint: 2, mistakes: { open: 3, repaired: 4 }, lastFive: [true, false, true, false, true] },
      ...Array.from({ length: 11 }, (_, i) => ({ topicId: `01JDEVE2EEXTRAT0P1C00000${String(i + 10)}`, mastery: 0.9, reviewOn: '2099-01-01', answers: 3, lastFive: [true, true, true] })),
    ],
  };
  for (const [width, height] of [[390, 844], [1440, 900]] as const) {
    test.describe(`what the answers show on the dashboard at ${width} px`, () => {
      const INSIGHTS = '**/api/adaptive/v1/insights';
      const finding = () => page.getByRole('region', { name: 'Quick answers go together with fewer right answers' });
      const open = async (answer: { status?: number; json: unknown }) => {
        await page.route(INSIGHTS, (route) => route.fulfill(answer));
        await page.setViewportSize({ width, height });
        await page.goto('/en/dashboard');
      };
      test.afterEach(() => page.unroute(INSIGHTS));
      test.afterAll(() => page.setViewportSize({ width: 1280, height: 720 }));

      test('one finding at first, and the rest with the keyboard', async () => {
        await open({ json: insights });
        await see(finding()).toContainText('From 188 answers');
        await see(finding().getByRole('link', { name: 'Go through my mistakes' })).toHaveAttribute('href', '/en/mistakes');
        // The filled button of the page belongs to the courses (ADR-0061).
        await see(page.locator('.qm-analytics .qm-button:not(.qm-button-secondary):visible')).toHaveCount(0);
        const numbers = page.getByRole('region', { name: 'Your numbers right now' });
        await see(numbers).toBeHidden();
        await page.getByText('Statistics, topics and habits').focus();
        await page.keyboard.press('Enter');
        await see(numbers).toContainText('7 of 11');
        await see(page.getByRole('heading', { name: 'Many of your right answers used a hint' })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      });

      test('each topic opens its numbers and one action, with the keyboard', async () => {
        await open({ json: insights });
        await openMore(page);
        const topics = page.getByRole('region', { name: 'Your topics' });
        const limits = topics.getByRole('button', { name: /^Limits To work on, 20 %/ });
        await see(limits).toContainText('Last answers, oldest first: right, wrong, right, wrong, right.');
        await limits.focus();
        await page.keyboard.press('Enter');
        await see(limits).toHaveAttribute('aria-expanded', 'true');
        await see(topics).toContainText('5 of 12');
        await page.keyboard.press('Tab');
        await see(topics.getByRole('link')).toBeFocused();
        // A strong topic has the word, not the number.
        await see(topics.getByRole('button', { name: /Strong/ }).first()).not.toContainText('%');
        await topics.getByRole('button', { name: 'Show all 12 topics' }).click();
        await see(topics.getByRole('button', { name: /Strong/ })).toHaveCount(11);
        const tries = page.getByRole('region', { name: 'Right on the first try over time' });
        await tries.getByText('Show as a table').click();
        await see(tries.getByRole('table')).toContainText('15 of 20 (75 %)');
        await see(tries).toContainText('26 of 40');
        // The topics stand right after the reviews and mistakes, also for the keyboard.
        const headings = await page.locator('.qm-ins-more h2').allTextContents();
        const from = headings.indexOf('Your numbers right now');
        expect(headings.slice(from, from + 3)).toEqual(['Your numbers right now', 'Your topics', 'Right on the first try over time']);
        // The filled button of the page belongs to the courses (ADR-0061).
        await see(page.locator('.qm-analytics .qm-button:not(.qm-button-secondary):visible')).toHaveCount(0);
        // The narrowest wide page, and one with the topic beside its list.
        for (const wide of [1024, 1280]) {
          await page.setViewportSize({ width: wide, height: 800 });
          expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${wide} px`).toBeLessThanOrEqual(0);
        }
      });

      test('a new student sees what the answers unlock', async () => {
        await open({ json: { ...insights, findings: [], firstTries: 4 } });
        await see(page.getByRole('region', { name: 'So far' })).toContainText('6 more, and you see your first numbers');
        await openMore(page);
        await see(page.getByRole('region', { name: 'What you unlock' })).toBeVisible();
        await see(page.getByRole('region', { name: 'Your topics' })).toHaveCount(0);
      });

      test('an outage says so and can be tried again', async () => {
        await open({ status: 503, json: { status: 503, code: 'MAINTENANCE' } });
        await see(page.getByRole('region', { name: 'What your answers show' }).getByRole('button', { name: 'Try again' })).toBeVisible();
      });
    });
  }

  test('practice works while the island is in maintenance', async () => {
    await setMaintenance(true);
    await page.route('**/api/config/client.json', (route) => route.fulfill({ json: { modules: { gamification: { maintenance: true } } } }));
    await page.goto('/en/island');
    await see(page.getByRole('main')).toContainText('Temporarily unavailable');
    await page.goto(`/en/practice/${COURSE}/${LIMITS_TOPIC}`);
    const exercise = await exerciseInSet(page, 'What is');
    await exercise.getByRole('radio', { name: '0', exact: true }).check();
    await exercise.getByRole('button', { name: 'Check answer' }).click();
    await see(exercise.getByText('Correct · 1 / 1 points', { exact: true })).toBeVisible();
  });
});
