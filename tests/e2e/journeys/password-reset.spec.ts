import { type Page } from '@playwright/test';
import { hasLocalStack, localStack, WEB_URL, webIsUp } from '../support/stack.js';
import { createStudent } from '../support/student.js';
import { test } from '../support/test.js';
import { consentEssentialOnly, emailedLink, see } from './journey.js';

test.skip(!hasLocalStack, 'needs the local stack: pnpm dev:setup, then pnpm dev start (docs/operations/local-dev.md)');
test.use({ baseURL: WEB_URL });

const form = (page: Page, button: string) => page.locator('form').filter({ has: page.getByRole('button', { name: button, exact: true }) });

async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/en/sign-in');
  const signInForm = form(page, 'Sign in');
  await signInForm.getByLabel('Email').fill(email);
  await signInForm.getByLabel('Password').fill(password);
  await signInForm.getByRole('button', { name: 'Sign in' }).click();
}

test('password reset: the emailed link sets a new password, and only the new one signs in', async ({ page }) => {
  test.skip(!(await webIsUp()), 'needs pnpm dev start: the student app does not answer on 127.0.0.1:3000');
  const stack = localStack();
  try {
    // Signed in once with its first password, so the refusal below is about the reset.
    const { email, password } = await createStudent(stack);
    const newPassword = `new-${password}`;

    await page.goto('/en/forgot-password');
    const reset = form(page, 'Send reset link');
    await reset.getByLabel('Email').fill(email);
    await reset.getByRole('button').click();
    await see(reset.getByRole('status')).toContainText('we sent it a link to set a new password');

    await page.goto(await emailedLink(email));
    await see(page).toHaveURL(/\/en\/reset-password$/);
    await consentEssentialOnly(page);
    const change = form(page, 'Change password');
    await change.getByLabel('New password').fill(newPassword);
    await change.getByLabel('Repeat password').fill(newPassword);
    await change.getByRole('button', { name: 'Show password' }).click();
    await see(change.getByLabel('New password')).toHaveAttribute('type', 'text');
    await change.getByRole('button', { name: 'Change password' }).click();
    await see(change.getByRole('status')).toHaveText('Your password was changed.');

    await page.goto('/en/account');
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await see(page).not.toHaveURL(/\/account/);
    await signIn(page, email, password);
    await see(form(page, 'Sign in').getByRole('alert')).toContainText('Sign-in failed.');
    await see(page.getByLabel('Email')).toHaveValue(email);
    await signIn(page, email, newPassword);
    await see(page).toHaveURL(/\/en\/dashboard$/);
  } finally {
    await stack.end();
  }
});
