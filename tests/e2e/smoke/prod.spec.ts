import { expect, test } from '@playwright/test';

// Read-only smoke suite for a deployed web app (README §14.1): `deploy.yml` runs it after the prod promotion, and a
// failure rolls production back. It never signs up, signs in or writes. Without SMOKE_WEB_URL (CI, local runs) it skips.
const baseURL = process.env['SMOKE_WEB_URL'];
const bypass = process.env['SMOKE_BYPASS'];
// Tutor and billing are in maintenance for the free launch, and their health needs AWS and Stripe settings.
const modules = (process.env['SMOKE_MODULES'] || 'profile content exams analytics adaptive planner notifications gamification').split(/\s+/).filter(Boolean);
const lessonPath = process.env['SMOKE_LESSON_PATH'];

test.skip(baseURL === undefined || baseURL === '', 'SMOKE_WEB_URL is not set');
test.use({ baseURL, extraHTTPHeaders: bypass ? { 'x-vercel-protection-bypass': bypass } : {} });

for (const module of modules) {
  test(`health: ${module} answers 200`, async ({ request }) => {
    const res = await request.get(`/api/${module}/v1/health`);
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'ok', module });
  });
}

test('lesson: a free lesson renders from its static bundle', async ({ page }) => {
  expect(lessonPath, 'set SMOKE_LESSON_PATH to a published free lesson, e.g. /en/courses/<courseId>/lessons/<lessonId>').toMatch(/^\/(en|sv)\/courses\/[^/]+\/lessons\/[^/]+$/);
  await page.goto(lessonPath as string);
  const article = page.locator('article');
  await expect(article.getByRole('heading', { level: 1 })).toBeVisible();
  // The tutor link renders only once the lesson bundle has loaded (features/lessons/views.tsx), even with the tutor off.
  await expect(article.locator('a[href*="contextType=lesson"]')).toBeVisible();
  await expect(article.getByRole('alert')).toHaveCount(0);
});

test('sign-up: the page loads with its form, nothing is submitted', async ({ page }) => {
  await page.goto('/en/sign-up');
  await expect(page.getByRole('heading', { level: 1, name: 'Create an account' })).toBeVisible();
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
});
