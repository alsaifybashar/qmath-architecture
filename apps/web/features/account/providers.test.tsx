import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./actions', () => ({ signInWithPassword: vi.fn(), signInWithProvider: vi.fn(), requestPasswordReset: vi.fn(), resendConfirmation: vi.fn(), enrolTotp: vi.fn(), verifyTotp: vi.fn() }));
const { default: SignInPage } = await import('../../app/[locale]/(auth)/sign-in/page');

afterEach(() => vi.unstubAllEnvs());

async function signInPage(authProviders: string | undefined, query: { auth?: string } = {}) {
  vi.stubEnv('AUTH_PROVIDERS', authProviders);
  return renderToStaticMarkup(await SignInPage({ params: Promise.resolve({ locale: 'en' }), searchParams: Promise.resolve(query) }));
}

describe('a failed email link', () => {
  it('is explained on the sign-in page, with a way to get a new one', async () => {
    const html = await signInPage(undefined, { auth: 'failed' });
    expect(html).toContain('The sign-in was not completed.');
    expect(html).toContain('id="resend-email"');
    expect(html).toContain('id="reset-email"');
    expect(await signInPage(undefined)).not.toContain('resend-email');
  });
});

describe('social sign-in on the sign-in page', () => {
  it.each([undefined, '', 'github'])('shows no provider and no heading for AUTH_PROVIDERS=%s', async (value) => {
    expect(await signInPage(value)).not.toMatch(/continue with/i);
  });

  it('shows only the listed providers', async () => {
    const html = await signInPage('apple, google');
    expect(html).toContain('Or continue with');
    expect(html).toContain('Continue with Google');
    expect(html).toContain('Continue with Apple');
    expect(html).not.toContain('Continue with Microsoft');
  });
});
