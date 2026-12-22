import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./actions', () => ({ signInWithPassword: vi.fn(), signInWithProvider: vi.fn(), requestPasswordReset: vi.fn(), enrolTotp: vi.fn(), verifyTotp: vi.fn() }));
const { default: SignInPage } = await import('../../app/[locale]/(auth)/sign-in/page');

afterEach(() => vi.unstubAllEnvs());

async function signInPage(authProviders: string | undefined) {
  vi.stubEnv('AUTH_PROVIDERS', authProviders);
  return renderToStaticMarkup(await SignInPage({ params: Promise.resolve({ locale: 'en' }), searchParams: Promise.resolve({}) }));
}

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
