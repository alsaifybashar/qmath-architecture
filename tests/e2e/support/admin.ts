import { createHmac } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { emailedLink, see, seeQrCode } from '../journeys/journey.js';
import { ADMIN_URL, SETTLE, postInternal, pump, type Stack } from './stack.js';

/** RFC 6238 with the defaults every authenticator app uses: SHA-1, 30 s, 6 digits. */
export function totp(secret: string): string {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const hash = createHmac('sha1', key).update(counter).digest();
  return String((hash.readUInt32BE((hash.at(-1) ?? 0) & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

let lastCode = '';

/** The next code not used here yet: Auth may refuse a code the second time, so this can wait for the next 30 s window. */
export async function freshTotp(secret: string): Promise<string> {
  let code = '';
  await expect.poll(() => (code = totp(secret)), { timeout: 40_000, intervals: [500] }).not.toBe(lastCode);
  return (lastCode = code);
}

/**
 * Signs an admin account in from the console's start page (a page with `baseURL` ADMIN_URL): the emailed link, then a
 * new authenticator. Returns the authenticator's secret, for the actions that ask for another code (`totp`, `freshTotp`).
 */
export async function signInAdmin(page: Page, email: string): Promise<string> {
  await page.goto('/');
  await page.getByRole('link', { name: 'Sign in' }).click();
  await page.getByLabel('E-mail').fill(email);
  await page.getByRole('button', { name: 'Send sign-in link' }).click();
  await see(page.getByRole('status')).toContainText('a sign-in link is on its way');
  await page.goto(await emailedLink(email));
  await see(page).toHaveURL(`${ADMIN_URL}/mfa`);
  await page.getByRole('button', { name: 'Set up authenticator' }).click();
  await seeQrCode(page);
  const secret = await page.locator('code').innerText();
  await page.getByLabel('Code').fill(await freshTotp(secret));
  await page.getByRole('button', { name: 'Verify' }).click();
  await see(page).toHaveURL(`${ADMIN_URL}/overview`);
  return secret;
}

/**
 * Unpublishes a course as an admin does, from a signed-in console page, then archives it: the student catalogue is a
 * static file that only a publisher run rewrites, so archiving alone would leave the course there for the other suites.
 */
export async function takeOffline(stack: Stack, page: Page, courseId: string): Promise<void> {
  const live = await stack.sql<{ id: string }>('select id from content.items where course_id = $1 and published_version is not null and unpublished_at is null', [courseId]);
  for (const { id } of live) {
    const res = await page.request.post(`/api/admin/v1/cms/items/${id}/unpublish`, { headers: { origin: ADMIN_URL } });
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
