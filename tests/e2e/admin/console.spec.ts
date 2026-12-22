import { createHmac } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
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

  test('CMS: an asset uploads to the Storage host', async () => {
    // `pnpm dev start` signs uploads for a host that never resolves; only a request the CSP allows gets this answer.
    await page.route('https://storage.qmath.test/**', (route) => route.fulfill({ headers: { 'access-control-allow-origin': '*' } }));
    await page.getByLabel(/^Image/).setInputFiles({ name: 'e2e.png', mimeType: 'image/png', buffer: Buffer.from('e2e') });
    await page.getByRole('button', { name: 'Upload', exact: true }).click();
    await see(page.getByText(/^Uploaded\./)).toBeVisible();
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
