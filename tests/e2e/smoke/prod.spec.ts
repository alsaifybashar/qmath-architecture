import { expect, test, type APIRequestContext } from '@playwright/test';

// Read-only smoke suite for a deployed web app (README §14.1): `deploy.yml` runs it after the prod promotion, and a
// failure rolls production back. It never signs up, signs in or writes. Without SMOKE_WEB_URL (CI, local runs) it skips.
const baseURL = process.env['SMOKE_WEB_URL'];
const bypass = process.env['SMOKE_BYPASS'];
// The student modules with a health route. A module that client.json flags off (enabled: false; at the free launch
// tutor and billing) is skipped, so client.json is the one place that says which modules are off.
const modules = ['profile', 'content', 'exams', 'tutor', 'analytics', 'adaptive', 'planner', 'notifications', 'gamification', 'billing'];
const lessonPath = process.env['SMOKE_LESSON_PATH'];

test.skip(baseURL === undefined || baseURL === '', 'SMOKE_WEB_URL is not set');
test.use({ baseURL, extraHTTPHeaders: bypass ? { 'x-vercel-protection-bypass': bypass } : {} });
// A deploy has just been promoted: allow for a cold start or a CDN miss before rolling back.
test.describe.configure({ retries: 2 });

let flaggedOff: Promise<Set<string>> | undefined;
function offModules(request: APIRequestContext): Promise<Set<string>> {
  flaggedOff ??= request.get('/api/config/client.json').then(async (res) => {
    expect(res.status(), 'client.json must answer').toBe(200);
    const modules = ((await res.json()) as { modules?: Record<string, { enabled?: boolean }> }).modules ?? {};
    return new Set(Object.entries(modules).filter(([, m]) => m.enabled === false).map(([name]) => name));
  });
  return flaggedOff;
}

for (const module of modules) {
  test(`health: ${module} answers 200`, async ({ request }) => {
    test.skip((await offModules(request)).has(module), `${module} is flagged off in client.json`);
    const res = await request.get(`/api/${module}/v1/health`);
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'ok', module });
  });
}

test('lesson: a free lesson renders from its static bundle', async ({ page, request }) => {
  if (!lessonPath) {
    const res = await request.get('/api/content/v1/courses');
    expect(res.status(), 'the course list must answer').toBe(200);
    test.skip(((await res.json()) as { courses: unknown[] }).courses.length === 0, 'no course is published yet');
  }
  expect(lessonPath, 'set SMOKE_LESSON_PATH to a published free lesson, e.g. /en/courses/<courseId>/lessons/<lessonId>').toMatch(/^\/(en|sv)\/courses\/[^/]+\/lessons\/[^/]+$/);
  await page.goto(lessonPath as string);
  const article = page.locator('article');
  await expect(article.getByRole('link', { name: /Back to|Tillbaka/ })).toBeVisible();
  // Until the bundle loads the page shows "Loading…" under the heading; a failed load shows an alert (lessons/views.tsx).
  await expect(article.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(article.getByText(/^(Loading…|Laddar…)$/)).toHaveCount(0);
  await expect(article.getByRole('alert')).toHaveCount(0);
});

test('sign-up: the page loads with its form, nothing is submitted', async ({ page }) => {
  await page.goto('/en/sign-up');
  await expect(page.getByRole('heading', { level: 1, name: 'Create an account' })).toBeVisible();
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
});
